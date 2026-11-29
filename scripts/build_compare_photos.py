"""Pick, for each radar candidate field, the NCHU drone photo field that looks most like it (田區比對 · 航拍).

The NCHU photos were not taken over the Taixi candidates, so this is a demo pairing: for every rice field
(rice + lodging, from the EffiRLD maps built by build_postflight_demo.py) we fit a rotated rectangle and
pick a partly lodged one whose shape and angle are closest to the candidate field's. Neither image is turned:
the radar stays as it is and the photo view is centred on the chosen field, so both show the field in the middle.

Usage: python scripts/build_compare_photos.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import rasterio
from scipy import ndimage
from shapely.geometry import MultiPoint, shape

ROOT = Path(__file__).resolve().parents[1]
DIR = ROOT / 'frontend/public/studio/postflight'
FIELDS = ROOT / 'frontend/public/studio/fields.geojson'
RADAR_VIEW_M = 2400                          # width of the radar view in 田區比對 (CompareScreen HALF_M × 2)
RICE = ((46, 204, 113), (230, 40, 40))       # overlay colours of rice and lodged rice


def rect(points):
    """Long-axis angle (degrees, y down), long side, short side, corners and centre of the min rotated rectangle."""
    r = MultiPoint(points).minimum_rotated_rectangle
    c = list(r.exterior.coords)[:4]
    sides = [(c[i], c[(i + 1) % 4]) for i in range(2)]
    (a, b), short = sorted(sides, key=lambda s: -math.dist(*s))
    angle = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    return angle, math.dist(a, b), max(math.dist(*short), 1e-6), c, (r.centroid.x, r.centroid.y)


def fold(deg):
    """An axis, not a direction: fold into (-90, 90]."""
    deg = (deg + 90) % 180 - 90
    return 90.0 if deg == -90 else deg


def field_shapes():
    out = {}
    for f in json.loads(FIELDS.read_text())['features']:
        g = shape(f['geometry'])
        # same local metres as the compare view's projector: origin at the mean ring vertex, y down
        verts = [v for poly in (g.geoms if g.geom_type == 'MultiPolygon' else [g]) for ring in [poly.exterior, *poly.interiors] for v in ring.coords]
        ox, oy = np.mean(verts, axis=0)
        k = 111_320
        pts = [((x - ox) * math.cos(math.radians(oy)) * k, (oy - y) * k) for x, y in verts]
        angle, long, short, _, (cx, cy) = rect(pts)
        out[f['properties']['field_id']] = {'angle': fold(angle), 'aspect': long / short, 'long': long, 'short': short, 'cx': cx, 'cy': cy}
    return out


def photo_fields(pid):
    with rasterio.open(DIR / f'{pid}.png') as src:
        rgba = np.moveaxis(src.read(), 0, -1)
    n = rgba.shape[0]
    rice = np.zeros(rgba.shape[:2], bool)
    for col in RICE:
        rice |= (rgba[..., :3] == col).all(-1)
    lodged = (rgba[..., :3] == RICE[1]).all(-1)
    # two ways to cut the rice into fields: smoothed as is, and eroded first so thin ridges split neighbours
    smooth = ndimage.binary_opening(ndimage.binary_closing(rice, iterations=2), iterations=2)
    core, k = ndimage.label(ndimage.binary_erosion(ndimage.binary_closing(rice, iterations=1), iterations=4))
    cuts = [ndimage.label(smooth)[0], np.where(rice, ndimage.grey_dilation(core, size=9), 0)]
    out = []
    for labels, i in ((lab, i) for lab in cuts for i in range(1, lab.max() + 1)):
        ys, xs = np.nonzero(labels == i)
        if len(xs) < 0.03 * n * n:
            continue
        if xs.min() == 0 or ys.min() == 0 or xs.max() == n - 1 or ys.max() == n - 1:
            continue                             # cut by the photo edge: its true shape is unknown
        angle, long, short, corners, (rx, ry) = rect(np.c_[xs, ys][::7])
        if long > 0.8 * n:
            continue                             # spans the whole photo: many fields run together
        if len(xs) / (long * short) < 0.7:
            continue                             # not field-shaped (several fields merged)
        out.append({'photo': pid, 'angle': fold(angle), 'aspect': long / short, 'long': long / n, 'short': short / n,
                    'cx': rx / n, 'cy': ry / n, 'outline': [[round(x / n, 4), round(y / n, 4)] for x, y in corners],
                    'lodged': float(lodged[labels == i].mean())})
    return out


def main():
    photos = [p['id'] for p in json.loads((DIR / 'postflight_demo.json').read_text())['photos']]
    pool = [c for pid in photos for c in photo_fields(pid)]
    print(len(pool), 'whole rice fields in', len(photos), 'photos')
    used, out = set(), {}
    for fid, f in field_shapes().items():
        # every field must show lodging: partly lodged fields only (both classes visible), then closest shape and angle, near the photo centre
        free = [c for c in pool if c['photo'] not in used]
        lodged = [c for c in free if 0.1 < c['lodged'] < 0.7] or [c for c in free if c['lodged'] > 0.05] or free
        best = min(lodged, key=lambda c: abs(math.log(c['aspect'] / f['aspect'])) + abs(fold(c['angle'] - f['angle'])) / 45
                   + 2 * math.hypot(c['cx'] - 0.5, c['cy'] - 0.5))      # the whole photo is shown: centre it like the radar
        used.add(best['photo'])
        out[fid] = {'photo': best['photo'], 'outline': best['outline'], 'lodged': round(best['lodged'], 3), 'at': [round(best['cx'], 4), round(best['cy'], 4)],
                    'radarShare': round(f['long'] / RADAR_VIEW_M, 3)}
        print(f'{fid}: aspect {f["aspect"]:.1f} angle {f["angle"]:.0f} -> {best["photo"]} aspect {best["aspect"]:.1f} angle {best["angle"]:.0f}, lodged {best["lodged"]:.0%}')
    (DIR / 'compare_match.json').write_text(json.dumps(out, separators=(',', ':')))


if __name__ == '__main__':
    main()
