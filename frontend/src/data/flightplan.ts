/**
 * Drone route for one group of fields: back-and-forth lines over the fields, from and back to a launch point,
 * split into sorties by the drone's flight time. Single nadir photos at 120 m, so lines are one photo width apart.
 */
import { type FieldGeometry, type LngLat, polygonRings } from './champi';
import type { Text } from '../i18n';

export interface DroneModel {
  key: string;
  label: Text;
  minutes: number;      // flight time on one battery
  speed: number;        // m/s while photographing
}

/** Generic classes, no brands (as in the proposal). */
export const DRONES: DroneModel[] = [
  { key: 'consumer', label: { zh: '消費級 · 20 分鐘', en: 'Consumer · 20 min' }, minutes: 20, speed: 8 },
  { key: 'pro', label: { zh: '專業級 · 30 分鐘', en: 'Professional · 30 min' }, minutes: 30, speed: 10 },
  { key: 'long', label: { zh: '長航時 · 45 分鐘', en: 'Long endurance · 45 min' }, minutes: 45, speed: 12 },
];

const SPACING = 120;      // m between lines: one photo width at 120 m with some side overlap
const RESERVE = 0.2;      // battery kept for landing and wind
const MERGE_GAP = 80;     // m; fields closer than this along a line are flown as one stretch

export interface Sortie {
  path: LngLat[];
  minutes: number;
}

export interface Plan {
  launch: LngLat;
  sorties: Sortie[];
  km: number;
  minutes: number;
}

function local(points: LngLat[]) {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  const kx = 111_320 * Math.cos((cy * Math.PI) / 180);
  const ky = 110_570;
  return {
    to: ([lng, lat]: LngLat): LngLat => [(lng - cx) * kx, (lat - cy) * ky],
    from: ([x, y]: LngLat): LngLat => [x / kx + cx, y / ky + cy],
  };
}

const dist = (a: LngLat, b: LngLat) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Launch point: the field corner nearest the group's centre, so it sits on a field edge rather than in the crop. */
export function launchPoint(fields: FieldGeometry[], centre: LngLat): LngLat {
  const corners = fields.flatMap((g) => polygonRings(g).flatMap((poly) => poly[0]));
  return corners.reduce((best, p) => (dist(p, centre) < dist(best, centre) ? p : best), corners[0]);
}

export function planRoute(fields: FieldGeometry[], launch: LngLat, drone: DroneModel): Plan {
  const rings = fields.flatMap((g) => polygonRings(g).map((poly) => poly[0]));
  const L = local(rings.flat());
  const boxes = rings.map((r) => {
    const pts = r.map(L.to);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const ymin = Math.min(...boxes.map((b) => b.y0));
  const ymax = Math.max(...boxes.map((b) => b.y1));

  // east–west lines; on each, the stretches that cross fields
  const waypoints: LngLat[] = [];
  let flip = false;
  for (let y = ymin + SPACING / 2; y < ymax + SPACING / 2; y += SPACING) {
    const hits = boxes.filter((b) => b.y0 - SPACING / 2 <= y && b.y1 + SPACING / 2 >= y).sort((a, b) => a.x0 - b.x0);
    if (!hits.length) continue;
    const runs: [number, number][] = [];
    for (const b of hits) {
      const last = runs[runs.length - 1];
      if (last && b.x0 - last[1] < MERGE_GAP) last[1] = Math.max(last[1], b.x1);
      else runs.push([b.x0, b.x1]);
    }
    const line = runs.flatMap(([a, b]) => [[a, y] as LngLat, [b, y] as LngLat]);
    waypoints.push(...(flip ? line.reverse() : line));
    flip = !flip;
  }

  // walk the lines, going home whenever the next leg plus the way back would use up the battery
  const home = L.to(launch);
  const budget = drone.minutes * 60 * (1 - RESERVE) * drone.speed;      // metres per sortie
  const sorties: { pts: LngLat[]; m: number }[] = [];
  let cur = { pts: [home], m: 0 };
  for (const w of waypoints) {
    const here = cur.pts[cur.pts.length - 1];
    if (cur.pts.length > 1 && cur.m + dist(here, w) + dist(w, home) > budget) {
      cur.m += dist(here, home);
      cur.pts.push(home);
      sorties.push(cur);
      cur = { pts: [home], m: 0 };
    }
    const from = cur.pts[cur.pts.length - 1];
    cur.m += dist(from, w);
    cur.pts.push(w);
  }
  cur.m += dist(cur.pts[cur.pts.length - 1], home);
  cur.pts.push(home);
  sorties.push(cur);

  const out = sorties.map((s) => ({ path: s.pts.map(L.from), minutes: s.m / drone.speed / 60 }));
  const metres = sorties.reduce((sum, s) => sum + s.m, 0);
  return { launch, sorties: out, km: metres / 1000, minutes: metres / drone.speed / 60 };
}

const ALTITUDE = 120;     // m above ground, as in the proposal

/** KML for drones whose app imports a route file (消費級 or no protocol support): one line per sortie, from the launch point. */
export function toKml(plan: Plan, name: string): string {
  const coords = (pts: LngLat[]) => pts.map(([lng, lat]) => `${lng.toFixed(7)},${lat.toFixed(7)},${ALTITUDE}`).join(' ');
  const lines = plan.sorties
    .map((s, i) => `<Placemark><name>${name} #${i + 1}</name><LineString><altitudeMode>relativeToGround</altitudeMode><coordinates>${coords(s.path)}</coordinates></LineString></Placemark>`)
    .join('');
  const [lng, lat] = plan.launch;
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${name}</name><Placemark><name>Launch</name><Point><coordinates>${lng},${lat},0</coordinates></Point></Placemark>${lines}</Document></kml>`;
}

/** MAVLink mission items for one sortie: take off, fly the waypoints, return to launch. */
export function toMavlink(plan: Plan, sortie: number) {
  const NAV_WAYPOINT = 16;
  const NAV_RETURN_TO_LAUNCH = 20;
  const NAV_TAKEOFF = 22;
  const pts = plan.sorties[sortie].path.slice(1, -1);      // the path starts and ends at the launch point
  return [
    { seq: 0, command: NAV_TAKEOFF, lat: plan.launch[1], lon: plan.launch[0], alt: ALTITUDE },
    ...pts.map(([lon, lat], i) => ({ seq: i + 1, command: NAV_WAYPOINT, lat, lon, alt: ALTITUDE })),
    { seq: pts.length + 1, command: NAV_RETURN_TO_LAUNCH, lat: 0, lon: 0, alt: 0 },
  ];
}
