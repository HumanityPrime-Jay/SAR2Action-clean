"""Build the simulated pre-typhoon flight demo shown on the 颱風前航拍 screen.

Everything typhoon-related here is simulated: no typhoon is active, so the forecast track mimics the fields of
CWA's 熱帶氣旋分析與預報資料 (W-C0034-005): forecast hour, centre position and the 15 m/s (七級風) radius.
Heading dates are simulated too. The parcels are real land-use survey parcels in Taixi: the paddy class, plus
dry-field parcels near the radar candidates taken as rice this crop (simulated; the survey marks most of west Taixi
as dry fields), plus the five radar candidates themselves, headed, so the fields 颱風後航拍 flies were flown before.

Steps, as in the proposal: storm-radius swath from the forecast → counties it reaches → paddy parcels headed by
the flight window → neighbouring parcels grouped so one battery covers one group → groups ordered from the office.

Usage: python scripts/build_preflight_demo.py path/to/counties-10t.json
(counties-10t.json: taiwan-atlas 1.1.0, 內政部國土測繪中心 county boundaries, simplified)
"""
from __future__ import annotations

import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from shapely.geometry import Point, Polygon, MultiPolygon, mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[1]
LANDUSE = ROOT / 'frontend/public/studio/landuse_farmland_taixi.geojson'
CANDIDATES = ROOT / 'frontend/public/studio/fields.geojson'
MAX_SIM_HA = 5                     # larger dry parcels are mixed land, not one rice field
NEAR_CANDIDATE_KM = 1.0            # dry fields this close to a radar candidate are simulated as rice
TOWNSHIPS = ROOT / 'frontend/public/studio/townships.geojson'
OUT = ROOT / 'frontend/public/studio/preflight_demo.json'

ISSUED = '2026-09-21T08:00:00+08:00'
# (forecast hour, lon, lat, 七級風暴風半徑 km): a track from east of Luzon into the Taiwan Strait.
TRACK = [(0, 127.8, 19.6, 60), (24, 126.1, 20.6, 70), (48, 124.3, 21.6, 80),
         (72, 122.4, 22.5, 90), (96, 120.4, 23.2, 90), (120, 118.6, 23.9, 80)]
FLIGHT_START, FLIGHT_END = date(2026, 9, 21), date(2026, 9, 23)   # 2–4 days before the +96 h closest approach
OFFICE = (120.2005, 23.7026)       # 臺西鄉公所
BATTERY_HA = 40                    # area one battery covers at 120 m, single nadir photos with light overlap
VLOS_KM = 0.8                      # fields within this of the group centre: the drone stays in sight of the launch point
SKIP_COUNTIES = {'連江縣', '金門縣'}

LAT0 = 23.5
KX, KY = 111.32 * math.cos(math.radians(LAT0)), 110.57   # km per degree, local equirectangular


def to_km(lon, lat):
    return lon * KX, lat * KY


def to_deg(x, y):
    return x / KX, y / KY


def decode_topo(path):
    topo = json.loads(Path(path).read_text())
    (sx, sy), (tx, ty) = topo['transform']['scale'], topo['transform']['translate']
    arcs = []
    for arc in topo['arcs']:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(idx):
        out = []
        for i in idx:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out += pts if not out else pts[1:]
        return out

    feats = []
    for g in topo['objects']['counties']['geometries']:
        polys = [g['arcs']] if g['type'] == 'Polygon' else g['arcs']
        geom = MultiPolygon([Polygon(ring(p[0]), [ring(h) for h in p[1:]]) for p in polys]).buffer(0)
        feats.append((g['properties']['COUNTYNAME'], g['properties']['COUNTYENG'], geom))
    return feats


def swath():
    """Union of storm circles along the track, hull between consecutive forecast points, in lon/lat."""
    circles = [Point(*to_km(lon, lat)).buffer(r, 64) for _, lon, lat, r in TRACK]
    parts = [unary_union([a, b]).convex_hull for a, b in zip(circles, circles[1:])]
    km = unary_union(parts)
    return Polygon([to_deg(x, y) for x, y in km.exterior.coords])


def area_ha(geom):
    polys = geom.geoms if geom.geom_type == 'MultiPolygon' else [geom]
    return sum(Polygon([to_km(x, y) for x, y in g.exterior.coords]).area for g in polys) * 100


def kmeans(pts, w, k, seed=7, iters=50):
    rng = np.random.default_rng(seed)
    c = pts[rng.choice(len(pts), k, replace=False)]
    for _ in range(iters):
        lab = np.argmin(((pts[:, None] - c[None]) ** 2).sum(-1), 1)
        c = np.array([np.average(pts[lab == j], 0, w[lab == j]) if (lab == j).any() else c[j] for j in range(k)])
    return lab


def rnd(geom, nd=4):
    def r(coords):
        return [[round(x, nd), round(y, nd)] for x, y in coords]
    if geom.geom_type == 'Polygon':
        return {'type': 'Polygon', 'coordinates': [r(geom.exterior.coords)] + [r(h.coords) for h in geom.interiors]}
    return {'type': 'MultiPolygon', 'coordinates': [[r(p.exterior.coords)] + [r(h.coords) for h in p.interiors] for p in geom.geoms]}


def main(counties_path):
    sw = swath()
    counties = []
    for name, eng, geom in decode_topo(counties_path):
        if name in SKIP_COUNTIES:
            continue
        counties.append({'name': {'zh': name, 'en': eng.replace(' County', '').replace(' City', '')},
                         'reached': geom.intersects(sw), 'geometry': rnd(geom.simplify(0.004), 3)})

    # simulated heading dates: a gentle north–south gradient (transplanting moves south to north) plus noise
    rng = np.random.default_rng(2026)
    fc = json.loads(LANDUSE.read_text())
    # only Taixi's own paddies: the layer is clipped to the radar map's extent, which reaches into neighbouring townships
    taixi = next(shape(f['geometry']) for f in json.loads(TOWNSHIPS.read_text())['features'] if f['properties']['name_zh'] == '台西鄉')
    cands = {f['properties']['field_id']: shape(f['geometry']) for f in json.loads(CANDIDATES.read_text())['features']}
    near = lambda g: min(math.hypot(*(np.subtract(to_km(g.centroid.x, g.centroid.y), to_km(c.centroid.x, c.centroid.y))))
                         for c in cands.values()) <= NEAR_CANDIDATE_KM
    paddies = [g for g, cls in ((shape(f['geometry']), f['properties']['class']) for f in fc['features'])
               if taixi.contains(g.centroid) and (cls == 'paddy' or (cls == 'dry' and near(g) and area_ha(g) <= MAX_SIM_HA))
               and not any(g.intersects(c) for c in cands.values())]          # the candidates' own outlines replace them
    lats = np.array([p.centroid.y for p in paddies])
    span = (lats - lats.min()) / (lats.max() - lats.min())
    offsets = np.round(span * 18 + rng.normal(0, 6, len(paddies)) + 4).astype(int)   # days after 9/05
    parcels = []
    for i, (p, off) in enumerate(zip(paddies, offsets)):
        heading = date(2026, 9, 5) + timedelta(days=int(off))
        parcels.append({'id': f'TX-{i + 1:04d}', 'geom': p, 'areaHa': area_ha(p), 'heading': heading,
                        'headed': heading <= FLIGHT_START})
    for k, (fid, g) in enumerate(cands.items()):
        parcels.append({'id': fid, 'geom': g, 'areaHa': area_ha(g), 'heading': date(2026, 9, 8) + timedelta(days=k), 'headed': True})

    headed = [p for p in parcels if p['headed']]
    pts = np.array([to_km(p['geom'].centroid.x, p['geom'].centroid.y) for p in headed])
    w = np.array([p['areaHa'] for p in headed])
    # split neighbouring parcels in two until each group fits one battery and stays within sight of one launch point
    lab = np.zeros(len(headed), int)
    todo, nxt = [np.arange(len(headed))], 0
    while todo:
        idx = todo.pop()
        reach = np.hypot(*(pts[idx] - np.average(pts[idx], 0, w[idx])).T).max()
        if (w[idx].sum() <= BATTERY_HA and reach <= VLOS_KM) or len(idx) == 1:
            lab[idx] = nxt
            nxt += 1
            continue
        half = kmeans(pts[idx], w[idx], 2)
        todo += [idx[half == 0], idx[half == 1]] if (half == 0).any() and (half == 1).any() else [idx[:1], idx[1:]]

    # order groups by a greedy route from the township office
    cent = {j: np.average(pts[lab == j], 0, w[lab == j]) for j in set(lab)}
    here, route = np.array(to_km(*OFFICE)), []
    left = set(cent)
    while left:
        j = min(left, key=lambda j: np.hypot(*(cent[j] - here)))
        route.append(j)
        here = cent[j]
        left.remove(j)
    # 2-opt: undo crossings left by the greedy route (start fixed at the office)
    stops = [np.array(to_km(*OFFICE))] + [cent[j] for j in route]
    better = True
    while better:
        better = False
        for a in range(1, len(stops) - 2):
            for b in range(a + 1, len(stops) - 1):
                d0 = np.hypot(*(stops[a - 1] - stops[a])) + np.hypot(*(stops[b] - stops[b + 1]))
                d1 = np.hypot(*(stops[a - 1] - stops[b])) + np.hypot(*(stops[a] - stops[b + 1]))
                if d1 < d0 - 1e-9:
                    stops[a:b + 1], route[a - 1:b] = stops[a:b + 1][::-1], route[a - 1:b][::-1]
                    better = True
    order = {j: n + 1 for n, j in enumerate(route)}
    for p, j in zip(headed, lab):
        p['group'] = order[j]

    groups = []
    for j in route:
        members = [p for p, l in zip(headed, lab) if l == j]
        hd = sorted(p['heading'] for p in members)
        lon, lat = to_deg(*cent[j])
        groups.append({'no': order[j], 'fields': len(members), 'areaHa': round(sum(p['areaHa'] for p in members), 1),
                       'headingFrom': hd[0].isoformat(), 'headingTo': hd[-1].isoformat(),
                       'centre': [round(lon, 5), round(lat, 5)],
                       'flightDay': (FLIGHT_START + timedelta(days=(order[j] - 1) * 3 // len(route))).isoformat()})

    out = {
        'simulated': True,
        'note': 'Simulated forecast and heading dates; parcels from the land-use survey in Taixi (paddy class, plus dry fields near the radar candidates simulated as rice) and the radar candidates.',
        'forecast': {'name': {'zh': '模擬颱風', 'en': 'Simulated typhoon'}, 'issued': ISSUED,
                     'source': {'zh': '欄位同中央氣象署熱帶氣旋分析與預報資料（W-C0034-005）', 'en': 'Fields as in CWA W-C0034-005'},
                     'points': [{'hr': h, 'lon': lon, 'lat': lat, 'r15km': r} for h, lon, lat, r in TRACK],
                     'swath': rnd(sw.simplify(0.01), 3)},
        'flight': {'start': FLIGHT_START.isoformat(), 'end': FLIGHT_END.isoformat(), 'closestHr': 96},
        'office': {'name': {'zh': '臺西鄉公所', 'en': 'Taixi Township Office'}, 'lonlat': list(OFFICE)},
        'counties': counties,
        'summary': {'paddies': len(parcels), 'paddyHa': round(sum(p['areaHa'] for p in parcels), 1),
                    'headed': len(headed), 'headedHa': round(float(w.sum()), 1), 'groups': len(groups), 'batteryHa': BATTERY_HA},
        'groups': groups,
        'parcels': [{'id': p['id'], 'areaHa': round(p['areaHa'], 2), 'heading': p['heading'].isoformat(),
                     'group': p.get('group'), 'geometry': rnd(p['geom'], 5)} for p in parcels],
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    reached = [c['name']['zh'] for c in counties if c['reached']]
    print(f'wrote {OUT.name}: {len(parcels)} paddies, {len(headed)} headed, {len(groups)} groups; reached: {reached}')


if __name__ == '__main__':
    main(sys.argv[1])
