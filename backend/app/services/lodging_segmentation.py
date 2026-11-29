"""Rice lodging segmentation of an uploaded drone photo with EffiRLD (NCHU, Apache-2.0), run through ONNX Runtime.

EffiRLD was trained on NCHU's UAV rice-lodging dataset at about 4.7 cm per pixel, so a georeferenced photo is resampled
to that resolution first. A plain JPEG keeps its own resolution; its EXIF GPS gives the location but not the area.
Model: data/models/effirld.onnx, exported from checkpoint-best.pth (outputs match PyTorch pixel for pixel).
"""
from __future__ import annotations

import base64
import math
import threading
import warnings
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.io import MemoryFile

ROOT = Path(__file__).resolve().parents[3]
MODEL = ROOT / 'data' / 'models' / 'effirld.onnx'
SAMPLE = ROOT / 'data' / 'drone' / 'wufeng_531.tif'

CLASSES = ('background', 'rice', 'road', 'arable', 'lodging')
# overlay colours (RGBA); background stays transparent
COLORS = np.array([(0, 0, 0, 0), (46, 204, 113, 150), (160, 160, 160, 150), (170, 110, 60, 150), (230, 40, 40, 190)], np.uint8)
TRAIN_GSD = 0.047           # metres per pixel of the training images
TILE = 512
MAX_SIDE = 6000             # after resampling; larger photos are scaled down to keep one request under a minute
PREVIEW_SIDE = 1400


class UnreadableImage(ValueError):
    pass


@dataclass
class Photo:
    rgb: np.ndarray                         # (H, W, 3) uint8
    gsd: float | None                       # metres per pixel, None when unknown
    footprint: list[list[float]] | None     # lon/lat corners, closed ring
    centre: list[float] | None              # lon/lat
    source: str                             # 'geotiff' | 'exif' | 'none'


_session = None
_lock = threading.Lock()


def _model():
    global _session
    with _lock:
        if _session is None:
            import onnxruntime as ort
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 2
            _session = ort.InferenceSession(str(MODEL), opts, providers=['CPUExecutionProvider'])
    return _session


def _exif_deg(value: str | None) -> float | None:
    """GDAL EXIF rational triple like '(24) (2) (51.3)' → decimal degrees."""
    if not value:
        return None
    parts = [float(p.strip('() ')) for p in value.split(') (')]
    return parts[0] + parts[1] / 60 + parts[2] / 3600 if len(parts) == 3 else None


def read_photo(data: bytes) -> Photo:
    try:
        with MemoryFile(data) as mem, mem.open() as src:
            if src.count < 3:
                raise UnreadableImage('Need an RGB photo')
            georef = src.crs is not None and not src.transform.is_identity
            if georef:
                # pixel size from the affine determinant, in metres (projected CRS) or converted from degrees
                det = abs(src.transform.a * src.transform.e - src.transform.b * src.transform.d)
                to_ll = Transformer.from_crs(src.crs, 'EPSG:4326', always_xy=True)
                cx, cy = src.transform * (src.width / 2, src.height / 2)
                centre = list(to_ll.transform(cx, cy))
                if src.crs.is_geographic:
                    det *= (111_320 ** 2) * math.cos(math.radians(centre[1]))
                gsd = math.sqrt(det)
                scale = gsd / TRAIN_GSD if abs(gsd / TRAIN_GSD - 1) > 0.15 else 1.0
                h, w = round(src.height * scale), round(src.width * scale)
                if max(h, w) > MAX_SIDE:
                    h, w = round(h * MAX_SIDE / max(h, w)), round(w * MAX_SIDE / max(h, w))
                rgb = src.read([1, 2, 3], out_shape=(3, h, w), resampling=Resampling.bilinear)
                corners = [src.transform * xy for xy in [(0, 0), (src.width, 0), (src.width, src.height), (0, src.height), (0, 0)]]
                footprint = [list(to_ll.transform(x, y)) for x, y in corners]
                gsd = gsd * src.height / h
                return Photo(np.moveaxis(rgb, 0, -1), gsd, footprint, centre, 'geotiff')
            tags = src.tags()
            h, w = src.height, src.width
            if max(h, w) > MAX_SIDE:
                h, w = round(h * MAX_SIDE / max(h, w)), round(w * MAX_SIDE / max(h, w))
            rgb = np.moveaxis(src.read([1, 2, 3], out_shape=(3, h, w), resampling=Resampling.bilinear), 0, -1)
    except rasterio.errors.RasterioIOError as exc:
        raise UnreadableImage('Not an image GDAL can read') from exc
    lat, lon = _exif_deg(tags.get('EXIF_GPSLatitude')), _exif_deg(tags.get('EXIF_GPSLongitude'))
    if lat is not None and lon is not None:
        lat *= -1 if tags.get('EXIF_GPSLatitudeRef', 'N').startswith('S') else 1
        lon *= -1 if tags.get('EXIF_GPSLongitudeRef', 'E').startswith('W') else 1
        return Photo(rgb, None, None, [lon, lat], 'exif')
    return Photo(rgb, None, None, None, 'none')


def segment(rgb: np.ndarray) -> np.ndarray:
    """Class id per pixel, tile by tile, decoded with EffiRLD's paddy guiding."""
    session = _model()
    h, w = rgb.shape[:2]
    pred = np.zeros((h, w), np.uint8)
    for y in range(0, h, TILE):
        for x in range(0, w, TILE):
            tile = rgb[y:y + TILE, x:x + TILE].astype(np.float32) / 127.5 - 1      # mean = std = 0.5
            th, tw = tile.shape[:2]
            ph, pw = (-th) % 8, (-tw) % 8
            if ph or pw:
                tile = np.pad(tile, ((0, ph), (0, pw), (0, 0)), mode='reflect')
            paddy, prob = session.run(None, {'image': np.moveaxis(tile, -1, 0)[None]})
            paddy, prob = paddy[0, :th, :tw], prob[0, :, :th, :tw]
            rice = np.where(prob[4] > prob[1], 4, 1)
            other = np.array([0, 2, 3])[prob[[0, 2, 3]].argmax(0)]
            pred[y:y + th, x:x + tw] = np.where(paddy > 0.5, rice, other)
    return pred


def _encode(arr: np.ndarray, driver: str, side: int) -> str:
    """Downscaled JPEG/PNG as a data URL; written without a geotransform on purpose."""
    h, w = arr.shape[:2]
    k = min(1.0, side / max(h, w))
    step = max(1, round(1 / k))
    small = arr[::step, ::step]
    bands = np.moveaxis(small, -1, 0)
    with MemoryFile() as mem, warnings.catch_warnings():
        warnings.simplefilter('ignore', rasterio.errors.NotGeoreferencedWarning)
        with mem.open(driver=driver, width=small.shape[1], height=small.shape[0], count=bands.shape[0], dtype='uint8',
                      **({'QUALITY': 75} if driver == 'JPEG' else {})) as dst:
            dst.write(bands)
        mime = 'image/jpeg' if driver == 'JPEG' else 'image/png'
        return f'data:{mime};base64,' + base64.b64encode(mem.read()).decode()


def analyse(data: bytes) -> dict:
    photo = read_photo(data)
    pred = segment(photo.rgb)
    counts = np.bincount(pred.ravel(), minlength=len(CLASSES))
    rice_px = counts[1] + counts[4]
    pixel_ha = photo.gsd ** 2 / 1e4 if photo.gsd else None
    return {
        'width': int(pred.shape[1]), 'height': int(pred.shape[0]),
        'gsd_m': round(photo.gsd, 4) if photo.gsd else None,
        'location_source': photo.source,
        'centre': photo.centre, 'footprint': photo.footprint,
        'share': {c: round(float(n) / pred.size, 4) for c, n in zip(CLASSES, counts)},
        'area_ha': {c: round(float(n) * pixel_ha, 3) for c, n in zip(CLASSES, counts)} if pixel_ha else None,
        'lodging_of_rice': round(float(counts[4] / rice_px), 4) if rice_px else None,
        'photo': _encode(photo.rgb, 'JPEG', PREVIEW_SIDE),
        'overlay': _encode(COLORS[pred], 'PNG', PREVIEW_SIDE),
        'model': 'EffiRLD (NCHU, Apache-2.0)',
    }


_sample_cache: dict | None = None


def analyse_sample() -> dict:
    """The NCHU dataset photo of Wufeng (CC BY 4.0), cached after the first run."""
    global _sample_cache
    if _sample_cache is None:
        _sample_cache = {**analyse(SAMPLE.read_bytes()),
                         'sample': {'name': '中興大學 無人機水稻倒伏語意分割影像資料集 · 臺中霧峰 2019',
                                    'license': 'CC BY 4.0'}}
    return _sample_cache
