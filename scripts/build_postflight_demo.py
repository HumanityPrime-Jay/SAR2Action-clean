"""Build the 颱風後航拍 demo: the same Taixi paddies as 颱風前航拍, after a simulated typhoon whose track shifted.

Real: the lodging maps, EffiRLD (data/models/effirld.onnx) run on nine NCHU UAV rice-lodging photos (CC BY 4.0) —
photo 531 from data/drone, the other eight from the NCHU test set.
Simulated: the updated forecast. The fields flown are radar screening's candidates (see PostflightScreen);
their lodging comes from the photos build_compare_photos.py pairs them with.

Usage: python scripts/build_postflight_demo.py path/to/towns-10t.json path/to/ricelodging_test.h5
(towns-10t.json: taiwan-atlas 1.1.0; its `counties` object is used for the counties the new track reaches)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import h5py
import numpy as np
import rasterio

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import scripts.build_preflight_demo as pre  # noqa: E402
from backend.app.services.lodging_segmentation import CLASSES, COLORS, SAMPLE, read_photo, segment  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'frontend/public/studio/postflight'
PREFLIGHT = ROOT / 'frontend/public/studio/preflight_demo.json'
GSD = 0.047
BLOCKS = ('509', '401', '276', '292', '417', '457', '327', '336')
SIDE = 512
ISSUED = '2026-09-24T08:00:00+08:00'
# the storm turned north a day before landfall: same first two points, later ones shifted north
SHIFT = [0, 0, 0.15, 0.3, 0.45, 0.6]


def save(arr, name, driver):
    step = max(1, arr.shape[0] // SIDE)
    small = np.moveaxis(arr[::step, ::step], -1, 0)
    with rasterio.open(OUT / name, 'w', driver=driver, width=small.shape[2], height=small.shape[1], count=small.shape[0],
                       dtype='uint8', **({'QUALITY': 80} if driver == 'JPEG' else {})) as dst:
        dst.write(small)


def photo(pid, rgb, gsd):
    pred = segment(rgb)
    save(rgb, f'{pid}.jpg', 'JPEG')
    save(COLORS[pred], f'{pid}.png', 'PNG')
    counts = np.bincount(pred.ravel(), minlength=len(CLASSES))
    return {'id': pid, 'name': f'NCHU {pid.split("-")[1]}',
            'areaHa': {c: round(float(n) * gsd ** 2 / 1e4, 3) for c, n in zip(CLASSES, counts)}}


def photos(h5_path):
    real = read_photo(SAMPLE.read_bytes())
    out = [photo('nchu-531', real.rgb, real.gsd)]
    with h5py.File(h5_path) as f:
        names = np.array([v.decode() if isinstance(v, bytes) else str(v) for v in f['filenames'][:]])
        for block in BLOCKS:
            idx = np.where(np.char.startswith(names, block + '_r'))[0]
            rgb = np.zeros((4096, 4096, 3), np.uint8)
            for i, tile in zip(idx, f['images'][idx[0]:idx[-1] + 1]):
                r, c = int(names[i].split('_r')[1][:2]), int(names[i].split('_c')[1][:2])
                rgb[r * 512:(r + 1) * 512, c * 512:(c + 1) * 512] = tile
            out.append(photo(f'nchu-{block}', rgb, GSD))
            print('segmented', block, file=sys.stderr)
    return out


def main(towns_path, h5_path):
    OUT.mkdir(parents=True, exist_ok=True)
    demo = json.loads(PREFLIGHT.read_text())
    track = [(h, lon, lat + d, r) for (h, lon, lat, r), d in zip(pre.TRACK, SHIFT)]
    pre.TRACK = track
    sw = pre.swath()
    before = {c['name']['zh'] for c in demo['counties'] if c['reached']}
    after = {name for name, _, geom in pre.decode_topo(towns_path) if name not in pre.SKIP_COUNTIES and geom.intersects(sw)}

    shots = photos(h5_path)
    out = {
        'simulated': True,
        'forecast': {'issued': ISSUED, 'points': [{'hr': h, 'lon': lon, 'lat': round(lat, 3), 'r15km': r} for h, lon, lat, r in track],
                     'swath': pre.rnd(sw.simplify(0.01), 3),
                     'added': sorted(after - before), 'dropped': sorted(before - after)},
        'photos': shots,
        'note': 'Simulated track update; lodging maps are EffiRLD on NCHU dataset photos (CC BY 4.0).',
    }
    for stale in ('s2_wufeng.jpg',):
        (OUT / stale).unlink(missing_ok=True)
    (OUT / 'postflight_demo.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(f'added {out["forecast"]["added"]}, dropped {out["forecast"]["dropped"]}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
