"""Suggest one launch point per flight group for 颱風前航拍 / 颱風後航拍.

A launch point has to be somewhere a car can stop, keep every field of the group in sight and lie outside drone
no-fly zones. So candidates are points along OpenStreetMap roads (every 20 m), those inside a no-fly zone are dropped,
and each group gets the candidate whose farthest field corner is nearest. The officer confirms or drags it on site;
confirmed points are stored in Cloud SQL (launch_sites) and preferred over these suggestions next time.

No-fly zones: CAA's drone map (drone.caa.gov.tw) cannot be exported, so the zone here is simulated.

Usage: python scripts/build_launch_sites.py [overpass.json]
(overpass.json: Overpass API `way[highway] ... out geom` over the Taixi map extent; fetched when not given)
"""
from __future__ import annotations

import json
import math
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from shapely.geometry import LineString, Point, mapping, shape

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / 'frontend/public/studio/preflight_demo.json'
CACHE = ROOT / 'data/osm/taixi_roads_overpass.json'
OUT = ROOT / 'frontend/public/studio/launch_sites.json'

BBOX = (23.6184, 120.074, 23.7988, 120.343)   # south, west, north, east: the Sentinel-2 layer
ROAD_CLASSES = 'primary|secondary|tertiary|unclassified|residential|service|track|living_street|road'
STEP_M = 20                                     # candidate spacing along a road
SEARCH_M = 1200                                 # candidates this close to the group centre
ROAD_NEAR_M = 1500                              # roads shipped to the browser: this close to any group
LAT0 = 23.7
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110540   # metres per degree

# Simulated no-fly zone (模擬): a 400 m circle, standing in for a zone announced by the county.
NOFLY = [{'name': {'zh': '模擬禁航區', 'en': 'Simulated no-fly zone'}, 'centre': (120.2232, 23.7262), 'radius_m': 400}]


def xy(p):
    return ((p[0] - 120.2) * KX, (p[1] - LAT0) * KY)


def lnglat(q):
    return (round(q[0] / KX + 120.2, 6), round(q[1] / KY + LAT0, 6))


def fetch() -> dict:
    s, w, n, e = BBOX
    q = f'[out:json][timeout:120];way["highway"~"^({ROAD_CLASSES})$"]({s},{w},{n},{e});out geom;'
    req = urllib.request.Request('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': q}).encode(), headers={'User-Agent': 'SAR2Action/1.0'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.load(r)


def main() -> None:
    osm = json.load(open(sys.argv[1])) if len(sys.argv) > 1 else json.load(open(CACHE)) if CACHE.exists() else fetch()
    demo = json.load(open(DEMO))
    roads = [LineString([xy((g['lon'], g['lat'])) for g in w['geometry']]) for w in osm['elements'] if len(w.get('geometry', [])) > 1]
    nofly = [Point(xy(z['centre'])).buffer(z['radius_m'], 32) for z in NOFLY]

    groups, near = {}, []
    for g in demo['groups']:
        corners = [xy(c) for p in demo['parcels'] if p['group'] == g['no'] for c in shape(p['geometry']).exterior.coords]
        centre = Point(xy(g['centre']))
        best = None
        for road in roads:
            if road.distance(centre) > SEARCH_M:
                continue
            for i in range(int(road.length // STEP_M) + 1):
                c = road.interpolate(i * STEP_M)
                if any(z.contains(c) for z in nofly):
                    continue
                reach = max(math.dist((c.x, c.y), k) for k in corners)
                if best is None or reach < best[0]:
                    best = (reach, c)
        groups[g['no']] = {'lonlat': lnglat((best[1].x, best[1].y)), 'reachM': round(best[0])}
        near.append(centre.buffer(ROAD_NEAR_M))

    # roads near the groups, so the browser can tell how far a dragged point is from the nearest road
    kept = [r for r in roads if any(a.intersects(r) for a in near)]
    out = {
        'source': {'roads': 'OpenStreetMap contributors (ODbL), via Overpass API', 'nofly': 'simulated'},
        'groups': groups,
        'nofly': [{'name': z['name'], 'geometry': {'type': 'Polygon', 'coordinates': [[lnglat(c) for c in poly.exterior.coords]]}} for z, poly in zip(NOFLY, nofly)],
        'roads': [[lnglat(c) for c in r.simplify(3).coords] for r in kept],
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    reach = sorted(v['reachM'] for v in groups.values())
    print(f'wrote {OUT.name}: {len(groups)} groups, reach {reach[0]}–{reach[-1]} m (median {reach[len(reach) // 2]}), {len(kept)} roads, {OUT.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
