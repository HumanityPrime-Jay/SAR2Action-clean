"""Sentinel-2 true colour over Taixi, a base layer for 颱風前航拍 / 颱風後航拍 (frontend/public/studio/<name>_s2.*).

Reads the L2A visual (TCI) COG of one scene from the Earth Search STAC catalogue (AWS open data), warps the
Taixi window to longitude/latitude so the map can place it by its corners, and writes a JPEG plus its bounds.
Pre-typhoon: the last clear pass before the simulated flight days (9/21–9/23), 9/16. Post-typhoon: the first clear
pass after the simulated landfall (9/25), 10/06; 9/26 and 10/01 are under cloud.

Usage: python scripts/build_s2_layer.py [ITEM_ID] [preflight|postflight]
"""
from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'frontend/public/studio'
ITEM = sys.argv[1] if len(sys.argv) > 1 else 'S2C_51QTG_20260916_0_L2A'
NAME = sys.argv[2] if len(sys.argv) > 2 else 'preflight'
STAC = 'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/'
MARGIN = (0.10, 0.04)  # degrees (lng, lat) around the 颱風前航拍 parcels: the wide map shows more east–west
DEG = 0.0001           # output pixel, about 10 m like the source


def bounds():
    demo = json.loads((OUT / 'preflight_demo.json').read_text())
    pts = [c for p in demo['parcels'] for poly in (
        [p['geometry']['coordinates']] if p['geometry']['type'] == 'Polygon' else p['geometry']['coordinates']) for ring in poly for c in ring]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return [round(v, 4) for v in (min(xs) - MARGIN[0], min(ys) - MARGIN[1], max(xs) + MARGIN[0], max(ys) + MARGIN[1])]


def main():
    item = json.load(urllib.request.urlopen(STAC + ITEM, timeout=60))
    west, south, east, north = bounds()
    w, h = round((east - west) / DEG), round((north - south) / DEG)
    rgb = np.zeros((3, h, w), np.uint8)
    with rasterio.open(item['assets']['visual']['href']) as src:
        for b in range(3):
            reproject(rasterio.band(src, b + 1), rgb[b], dst_transform=from_bounds(west, south, east, north, w, h),
                      dst_crs='EPSG:4326', resampling=Resampling.bilinear)
    # TCI is dark on screen: a mild gamma lift keeps fields readable under the coloured parcels
    lifted = (255 * (rgb / 255) ** 0.8).astype(np.uint8)
    with rasterio.open(OUT / f'{NAME}_s2.jpg', 'w', driver='JPEG', width=w, height=h, count=3, dtype='uint8', QUALITY=82) as dst:
        dst.write(lifted)
    (OUT / f'{NAME}_s2.json').write_text(json.dumps({
        'id': ITEM, 'date': item['properties']['datetime'][:10], 'bounds': [west, south, east, north],
        'source': 'Copernicus Sentinel-2 L2A (Earth Search, AWS Open Data)'}))
    print(ITEM, w, 'x', h, [west, south, east, north])


if __name__ == '__main__':
    main()
