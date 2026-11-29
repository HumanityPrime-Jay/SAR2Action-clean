import React, { useEffect, useMemo, useRef, useState } from 'react';
import { type FieldGeometry, type LngLat, MAP_EXTENT, TOWNSHIPS, geometryPath, polygonRings } from '../data/champi';
import { DRONES, type DroneModel, type Plan, launchPoint, toKml, toMavlink } from '../data/flightplan';
import { type LaunchSite, confirmLaunchSite, fetchLaunchSites } from '../api/launchSites';
import { type Text, useT } from '../i18n';
import { Icon } from '../ui/shared';

/** Simulated forecast + real Taixi paddy parcels, built by scripts/build_preflight_demo.py. */
export interface TaixiDemo {
  forecast: { name: Text; issued: string; source: Text; points: ForecastPoint[]; swath: FieldGeometry };
  flight: { start: string; end: string; closestHr: number };
  office: { name: Text; lonlat: LngLat };
  counties: { name: Text; reached: boolean; geometry: FieldGeometry }[];
  summary: { paddies: number; paddyHa: number; headed: number; headedHa: number; groups: number; batteryHa: number };
  groups: { no: number; fields: number; areaHa: number; headingFrom: string; headingTo: string; centre: LngLat; flightDay: string }[];
  parcels: { id: string; areaHa: number; heading: string; group: number | null; geometry: FieldGeometry }[];
}
export interface ForecastPoint {
  hr: number;
  lon: number;
  lat: number;
  r15km: number;
}

export const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
export const pad2 = (n: number) => String(n).padStart(2, '0');
export const SORTIE_COLOR = ['#FFFFFF', '#7FDBFF', '#FFB3E6', '#B9F18C', '#FFD08A'];

export function projection(points: LngLat[], W: number, pad: number) {
  const lngs = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const [w, e, s, n] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
  const dx = (e - w) * pad;
  const dy = (n - s) * pad;
  const cos = Math.cos((((n + s) / 2) * Math.PI) / 180);
  const k = W / ((e - w + 2 * dx) * cos);
  const xy = ([lng, lat]: LngLat): LngLat => [(lng - w + dx) * cos * k, (n + dy - lat) * k];
  const lnglat = ([x, y]: LngLat): LngLat => [x / (cos * k) + w - dx, n + dy - y / k];
  return { W, H: (n - s + 2 * dy) * k, xy, lnglat, pxPerKm: k / 111.32 };
}

export function useJson<T>(url: string) {
  const [data, setData] = useState<T | null | 'error'>(null);
  useEffect(() => {
    let live = true;
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: T) => live && setData(d))
      .catch(() => live && setData('error'));
    return () => {
      live = false;
    };
  }, [url]);
  return data;
}

/** Farthest a field may be from the launch point and still be flown within sight, as the groups are built. */
export const SIGHT_M = 800;
/** A launch point farther than this from a road is somewhere a car cannot stop. */
export const ROAD_M = 30;
const AREA = 'taixi';
const LOCAL_SITES = `sar2action.launchSites.${AREA}`;

/** Built by scripts/build_launch_sites.py: a road-side suggestion per group, the no-fly zones (simulated) and nearby roads. */
interface LaunchData {
  groups: Record<string, { lonlat: LngLat; reachM: number }>;
  nofly: { name: Text; geometry: FieldGeometry }[];
  roads: LngLat[][];
}

const metres = (a: LngLat, b: LngLat) => {
  const cos = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * cos * 111320, (a[1] - b[1]) * 110540);
};

function inside(p: LngLat, ring: LngLat[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Metres from p to the nearest road segment, in a local flat frame around p. */
function toRoad(p: LngLat, roads: LngLat[][]) {
  const kx = 111320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110540;
  let best = Infinity;
  for (const road of roads)
    for (let i = 1; i < road.length; i++) {
      const ax = (road[i - 1][0] - p[0]) * kx, ay = (road[i - 1][1] - p[1]) * ky;
      const bx = (road[i][0] - p[0]) * kx, by = (road[i][1] - p[1]) * ky;
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  return best;
}

function readLocal(): LaunchSite[] {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_SITES) ?? '[]');
  } catch {
    return [];
  }
}

export interface LaunchCheck {
  /** Where the point came from: a site an officer confirmed before, or the system's road-side suggestion. */
  source: 'site' | 'road';
  moved: boolean;
  /** Metres to the farthest field corner. */
  reach: number;
  noFly: boolean;
  /** Metres to the nearest road, null before the road data loads. */
  road: number | null;
}

/**
 * Launch point of every group. A point an officer confirmed before wins when it keeps the whole group in sight and
 * lies outside every no-fly zone; otherwise the system's road-side suggestion. The officer can drag it and confirm:
 * confirmed points go to the database (authorities) or stay in this browser.
 */
export function useLaunchPoints(demo: TaixiDemo) {
  const data = useJson<LaunchData>('/studio/launch_sites.json');
  const ld = data && data !== 'error' ? data : null;
  const [sites, setSites] = useState<LaunchSite[]>([]);
  const [draft, setDraft] = useState<Record<number, LngLat>>({});
  useEffect(() => {
    let live = true;
    fetchLaunchSites(AREA)
      .catch(() => [] as LaunchSite[])
      .then((server) => live && setSites([...server, ...readLocal()]));
    return () => {
      live = false;
    };
  }, []);

  const corners = useMemo(() => {
    const out = new Map<number, LngLat[]>();
    for (const g of demo.groups) out.set(g.no, demo.parcels.filter((p) => p.group === g.no).flatMap((p) => polygonRings(p.geometry).flatMap((poly) => poly[0])));
    return out;
  }, [demo]);
  const reachFrom = (no: number, at: LngLat) => Math.max(...corners.get(no)!.map((c) => metres(at, c)));
  const noFly = (at: LngLat) => !!ld?.nofly.some((z) => polygonRings(z.geometry).some((poly) => inside(at, poly[0])));

  const suggested = useMemo(() => {
    const out = new Map<number, { at: LngLat; source: LaunchCheck['source'] }>();
    for (const g of demo.groups) {
      const known = sites
        .map((s) => ({ at: s.lonlat, reach: reachFrom(g.no, s.lonlat) }))
        .filter((s) => s.reach <= SIGHT_M && !noFly(s.at))
        .sort((a, b) => a.reach - b.reach)[0];
      const road = ld?.groups[g.no]?.lonlat;
      out.set(g.no, known ? { at: known.at, source: 'site' } : { at: road ?? launchPoint(demo.parcels.filter((p) => p.group === g.no).map((p) => p.geometry), g.centre), source: 'road' });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo, sites, ld, corners]);

  const launches = useMemo(() => new Map([...suggested].map(([no, s]) => [no, draft[no] ?? s.at])), [suggested, draft]);
  return {
    launches,
    suggested: useMemo(() => new Map([...suggested].map(([no, s]) => [no, s.at])), [suggested]),
    nofly: ld?.nofly ?? [],
    move: (no: number, p: LngLat) => setDraft((d) => ({ ...d, [no]: p })),
    reset: (no: number) =>
      setDraft((d) => {
        const { [no]: _, ...rest } = d;
        return rest;
      }),
    check: (no: number): LaunchCheck => {
      const at = launches.get(no)!;
      return { source: suggested.get(no)!.source, moved: no in draft, reach: reachFrom(no, at), noFly: noFly(at), road: ld ? toRoad(at, ld.roads) : null };
    },
    /** Keeps the group's current point: in the database when the server takes it, else in this browser. */
    confirm: async (no: number): Promise<'db' | 'local'> => {
      const at = launches.get(no)!;
      let where: 'db' | 'local' = 'db';
      let site: LaunchSite;
      try {
        site = await confirmLaunchSite(AREA, at);
      } catch {
        where = 'local';
        site = { id: -Date.now(), lonlat: at, note: null, confirmed_at: new Date().toISOString() };
        try {
          localStorage.setItem(LOCAL_SITES, JSON.stringify([...readLocal(), site]));
        } catch {
          // storage blocked: the point still holds for this visit
        }
      }
      setSites((s) => [site, ...s]);
      setDraft((d) => {
        const { [no]: _, ...rest } = d;
        return rest;
      });
      return where;
    },
  };
}

/** Under the plan title: where the launch point came from, what is wrong with it, and confirming it. */
export function LaunchNote({ check, onReset, onConfirm }: { check: LaunchCheck; onReset: () => void; onConfirm: () => Promise<'db' | 'local'> }) {
  const t = useT();
  const [saved, setSaved] = useState<'db' | 'local' | null>(null);
  const [busy, setBusy] = useState(false);
  const { source, moved, reach, noFly, road } = check;
  const blocked = noFly || reach > SIGHT_M;
  const warns = [
    noFly && t('投放點在禁航區內', 'The launch point is in a no-fly zone'),
    reach > SIGHT_M && t(`最遠的田離投放點 ${Math.round(reach)} 公尺，超過 ${SIGHT_M} 公尺的目視範圍`, `Farthest field is ${Math.round(reach)} m away, beyond the ${SIGHT_M} m line of sight`),
    road != null && road > ROAD_M && t(`離最近的道路 ${Math.round(road)} 公尺`, `${Math.round(road)} m from the nearest road`),
  ].filter(Boolean);
  return (
    <div className="launch-note">
      <p className="cap">
        {moved ? t('投放點已調整', 'Launch point moved') : source === 'site' ? t('沿用已確認的投放點', 'Confirmed launch point') : t('系統建議的投放點', 'Suggested launch point')} ·{' '}
        {t('拖動地圖上的三角形調整', 'drag the triangle on the map to move it')}
        {moved && (
          <button className="link" onClick={onReset}>
            {t('回到建議點', 'Back to the suggestion')}
          </button>
        )}
      </p>
      {warns.map((w) => (
        <p key={w as string} className="launch-warn" role="alert">
          {w}
        </p>
      ))}
      {(moved || source === 'road') && (
        <button
          className="btn btn-line launch-confirm"
          disabled={blocked || busy}
          onClick={async () => {
            setBusy(true);
            setSaved(await onConfirm());
            setBusy(false);
          }}
        >
          {t('確認投放點', 'Confirm launch point')}
        </button>
      )}
      {saved && (
        <p className="cap launch-saved" role="status">
          {saved === 'db' ? t('已存入資料庫，下次颱風沿用', 'Saved to the database for the next typhoon') : t('已存在這台電腦；登入農政帳號會存入資料庫', 'Kept in this browser; sign in as an authority to save it to the database')}
        </p>
      )}
    </div>
  );
}

/** How the map paints one field. */
export interface FieldStyle {
  fill: string;
  opacity: number;
  stroke: string;
  strokeOpacity: number;
}

export function useS2Layer(name: 'preflight' | 'postflight') {
  const t = useT();
  const s2 = useJson<{ date: string; bounds: [number, number, number, number] }>(`/studio/${name}_s2.json`);
  const [on, setOn] = useState(true);
  if (!s2 || s2 === 'error') return { base: null, toggle: null };
  return {
    base: on ? { href: `/studio/${name}_s2.jpg`, bounds: s2.bounds } : null,
    toggle: (
      <div className="layers" style={{ marginTop: 6 }}>
        <label>
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
          Sentinel-2 {t('真彩', 'true colour')} {md(s2.date)}
        </label>
      </div>
    ),
  };
}

function BaseImage({ base, xy }: { base: { href: string; bounds: [number, number, number, number] }; xy: (p: LngLat) => LngLat }) {
  const [w, s, e, n] = base.bounds;
  const [x0, y0] = xy([w, n]);
  const [x1, y1] = xy([e, s]);
  return <image href={base.href} x={x0} y={y0} width={x1 - x0} height={y1 - y0} preserveAspectRatio="none" opacity={0.85} aria-hidden="true" />;
}

export function TaixiMap({
  demo,
  style,
  sel,
  onSel,
  launches,
  plan,
  groupColor,
  label,
  base,
  suggested,
  onMove,
  nofly,
}: {
  demo: TaixiDemo;
  style: (p: TaixiDemo['parcels'][number]) => FieldStyle;
  sel: number | null;
  onSel: (no: number | null) => void;
  launches: Map<number, LngLat>;
  plan: Plan | null;
  groupColor: (no: number) => string;
  label: string;
  /** Optional satellite image under the fields, placed by its west/south/east/north corners. */
  base?: { href: string; bounds: [number, number, number, number] } | null;
  /** The system's suggestions, drawn faintly where the officer moved a launch point away from one. */
  suggested?: Map<number, LngLat>;
  /** Drop a dragged launch point; only the selected group's point can be dragged. */
  onMove?: (no: number, p: LngLat) => void;
  /** Drone no-fly zones, drawn over the fields. */
  nofly?: { name: Text; geometry: FieldGeometry }[];
}) {
  const t = useT();
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ no: number; at: LngLat } | null>(null);
  // the radar map's extent, so the three steps show the same place, grown where needed to keep every field in view
  const P = useMemo(() => {
    const pts = demo.parcels.flatMap((p) => polygonRings(p.geometry).flat(2));
    const lng = pts.map((p) => p[0]);
    const lat = pts.map((p) => p[1]);
    const m = 0.004;      // degrees of margin around the outermost fields (~400 m), room for launch markers
    return projection(
      [
        [Math.min(MAP_EXTENT.west, Math.min(...lng) - m), Math.min(MAP_EXTENT.south, Math.min(...lat) - m)],
        [Math.max(MAP_EXTENT.east, Math.max(...lng) + m), Math.max(MAP_EXTENT.north, Math.max(...lat) + m)],
      ],
      900,
      0,
    );
  }, [demo]);
  const shapes = useMemo(() => demo.parcels.map((p) => ({ ...p, d: geometryPath(p.geometry, P.xy) })), [demo, P]);
  const towns = useMemo(() => TOWNSHIPS.map((tw) => geometryPath(tw.geometry, P.xy)), [P]);
  const office = P.xy(demo.office.lonlat);
  const toLngLat = (e: React.PointerEvent) => {
    const m = svg.current!.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return P.lnglat([p.x, p.y]);
  };

  return (
    <svg
      ref={svg}
      className="map"
      viewBox={`0 0 ${P.W} ${P.H}`}
      preserveAspectRatio="xMidYMid meet"
      aria-label={label}
      onPointerMove={(e) => {
        const at = drag && toLngLat(e);
        if (at) setDrag({ no: drag.no, at });
      }}
      onPointerUp={() => {
        if (drag) onMove?.(drag.no, drag.at);
        setDrag(null);
      }}
    >
      {base && <BaseImage base={base} xy={P.xy} />}
      <g className="townships" aria-hidden="true">
        {towns.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      {shapes.map((p) => {
        const s = style(p);
        return (
          <path
            key={p.id}
            d={p.d}
            fillRule="evenodd"
            fill={s.fill}
            fillOpacity={s.opacity}
            stroke={s.stroke}
            strokeOpacity={s.strokeOpacity}
            strokeWidth={p.group != null && p.group === sel ? 2 : 0.8}
            onClick={() => p.group != null && onSel(p.group === sel ? null : p.group)}
            style={{ cursor: p.group != null ? 'pointer' : 'default' }}
          />
        );
      })}
      {nofly?.map((z, i) => {
        // label under the zone, clear of the launch triangles around it
        const pts = polygonRings(z.geometry)[0][0].map(P.xy);
        const x = pts.reduce((a, q) => a + q[0], 0) / pts.length;
        const y = Math.max(...pts.map((q) => q[1])) + 16;
        return (
          <g key={i} className="nofly" aria-label={t(z.name)}>
            <path d={geometryPath(z.geometry, P.xy)} fill="#D7322A" fillOpacity="0.22" stroke="#FF6B5E" strokeWidth="2" strokeDasharray="6 4" />
            <text x={x} y={y} textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" paintOrder="stroke" stroke="#7A1610" strokeWidth="3">
              {t(z.name)}
            </text>
          </g>
        );
      })}
      {plan?.sorties.map((s, i) => (
        <polyline key={i} points={s.path.map((q) => P.xy(q).join(',')).join(' ')} fill="none" stroke={SORTIE_COLOR[i % SORTIE_COLOR.length]} strokeWidth="1.6" strokeLinejoin="round" />
      ))}
      {sel != null &&
        suggested &&
        launches.get(sel) !== suggested.get(sel) &&
        (() => {
          const [x, y] = P.xy(suggested.get(sel)!);
          return <path d={`M${x},${y - 23} L${x + 20},${y + 12} L${x - 20},${y + 12}Z`} fill="none" stroke="#fff" strokeOpacity="0.6" strokeWidth="2" strokeDasharray="4 3" aria-hidden="true" />;
        })()}
      {demo.groups.map((g) => {
        const on = g.no === sel;
        const [x, y] = P.xy(drag?.no === g.no ? drag.at : launches.get(g.no)!);
        const draggable = on && !!onMove;
        return (
          <g
            key={g.no}
            className={draggable ? 'launch draggable' : 'launch'}
            transform={`translate(${x} ${y})`}
            onClick={() => !draggable && onSel(on ? null : g.no)}
            onPointerDown={(e) => {
              if (!draggable) return;
              e.preventDefault();
              svg.current?.setPointerCapture?.(e.pointerId);
              setDrag({ no: g.no, at: launches.get(g.no)! });
            }}
            style={{ cursor: draggable ? (drag ? 'grabbing' : 'grab') : 'pointer', touchAction: 'none' }}
            opacity={sel == null || on ? 1 : 0.45}
          >
            <path d={on ? 'M0,-30 L26,16 L-26,16Z' : 'M0,-23 L20,12 L-20,12Z'} fill="#000" stroke={groupColor(g.no)} strokeWidth={on ? 3.5 : 2.5} />
            <text textAnchor="middle" y={on ? 10 : 8} fontFamily="IBM Plex Mono" fontSize={on ? 19 : 15} fontWeight="700" fill="#fff">
              {g.no}
            </text>
          </g>
        );
      })}
      <g transform={`translate(${office[0]} ${office[1]})`}>
        <rect x="-10" y="-10" width="20" height="20" fill="#D7322A" stroke="#fff" strokeWidth="2" />
        <text x="16" y="6" fontSize="17" fontWeight="700" fill="#fff" paintOrder="stroke" stroke="#000" strokeWidth="3">
          {t(demo.office.name)}
        </text>
      </g>
      <g transform={`translate(${P.W - 150} ${P.H - 30})`} fontFamily="IBM Plex Mono" fontSize="9" fill="#BFD0F5">
        <rect width={P.pxPerKm} height="5" fill="#BFD0F5" />
        <rect x={P.pxPerKm} width={P.pxPerKm} height="5" fill="none" stroke="#BFD0F5" />
        <text y="18">0</text>
        <text x={P.pxPerKm - 4} y="18">1</text>
        <text x={2 * P.pxPerKm - 8} y="18">2 km</text>
        <text y="-8">{t('道路 © OpenStreetMap', 'Roads © OpenStreetMap')}</text>
      </g>
    </svg>
  );
}

/** Small overview of Taiwan with one or two forecast tracks (solid = current, dashed = earlier). */
export function TrackOverview({ demo, tracks, swath }: { demo: TaixiDemo; tracks: { points: ForecastPoint[]; dashed?: boolean; color: string }[]; swath: FieldGeometry }) {
  const O = useMemo(
    () => projection(demo.counties.flatMap((c) => polygonRings(c.geometry).flat(2)).concat(tracks.flatMap((tr) => tr.points.map((p) => [p.lon, p.lat] as LngLat))), 250, 0.06),
    [demo, tracks],
  );
  return (
    <svg width={O.W} height={O.H} viewBox={`0 0 ${O.W} ${O.H}`} style={{ display: 'block', marginTop: 6 }} aria-hidden="true">
      <path d={geometryPath(swath, O.xy)} fill="#F2C14E" fillOpacity=".12" stroke="#F2C14E" strokeOpacity=".7" strokeDasharray="3 3" />
      {demo.counties.map((c, i) => (
        <path key={i} d={geometryPath(c.geometry, O.xy)} fill="#BFD0F5" fillOpacity=".1" stroke="#BFD0F5" strokeOpacity=".6" strokeWidth=".6" />
      ))}
      {tracks.map((tr, k) => (
        <g key={k}>
          <polyline points={tr.points.map((p) => O.xy([p.lon, p.lat]).join(',')).join(' ')} fill="none" stroke={tr.color} strokeWidth="1.5" strokeDasharray={tr.dashed ? '3 3' : undefined} />
          {tr.points.map((p) => {
            const [x, y] = O.xy([p.lon, p.lat]);
            return <circle key={p.hr} cx={x} cy={y} r="2.5" fill={tr.color} />;
          })}
        </g>
      ))}
    </svg>
  );
}

function download(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Drone choice and the planned route for one group: sorties, flight time, route length, and how the route
 * reaches the drone — sent over MAVLink after the officer confirms, or a KML file for the drone's own app.
 */
export function PlanCard({
  title,
  plan,
  drone,
  onDrone,
  onBack,
  actions,
  note,
}: {
  title: string;
  plan: Plan;
  drone: DroneModel;
  onDrone: (d: DroneModel) => void;
  onBack: () => void;
  actions?: React.ReactNode;
  /** Under the title, e.g. whether the launch point is the suggestion (LaunchNote). */
  note?: React.ReactNode;
}) {
  const t = useT();
  // demo: no drone is connected, so dispatch only builds the MAVLink missions and reports their size
  const [sent, setSent] = useState<number | null>(null);
  useEffect(() => setSent(null), [plan]);
  const file = `sar2action-${title.replace(/[^\w]+/g, '-')}`;
  return (
    <section className="plan" aria-labelledby="plan-title">
      <div className="plan-top">
        <button className="btn btn-line" onClick={onBack}>
          <Icon name="back" />
          {t('清單', 'List')}
        </button>
        {actions}
      </div>
      <div className="eyebrow">{t('投放規劃', 'Launch plan')}</div>
      <h2 id="plan-title" className="h3">
        {title}
      </h2>
      {note}
      <div className="seg plan-models" role="group" aria-label={t('機型', 'Drone')}>
        {DRONES.map((d) => (
          <button key={d.key} aria-pressed={d.key === drone.key} onClick={() => onDrone(d)}>
            {t(d.label)}
          </button>
        ))}
      </div>
      <dl className="plan-facts">
        <dt>{t('電池（原地更換）', 'Batteries (swapped on site)')}</dt>
        <dd>{t(`${plan.sorties.length} 顆`, `${plan.sorties.length}`)}</dd>
        <dt>{t('總飛行時間', 'Flight time')}</dt>
        <dd>
          {Math.max(1, Math.round(plan.minutes))} {t('分鐘', 'min')}
        </dd>
        <dt>{t('航線長度', 'Route')}</dt>
        <dd>{plan.km.toFixed(1)} km</dd>
      </dl>
      <div className="legend plan-sorties">
        {plan.sorties.map((s, i) => (
          <span key={i}>
            <i style={{ background: SORTIE_COLOR[i % SORTIE_COLOR.length] }} />
            {t(`第 ${i + 1} 顆 ${Math.max(1, Math.round(s.minutes))} 分`, `#${i + 1} ${Math.max(1, Math.round(s.minutes))} min`)}
          </span>
        ))}
      </div>
      <div className="plan-send">
        {sent == null ? (
          <button className="btn btn-primary" onClick={() => setSent(plan.sorties.reduce((n, _, i) => n + toMavlink(plan, i).length, 0))}>
            {t('確認派飛', 'Dispatch')}
          </button>
        ) : (
          <span className="plan-sent" role="status">
            {t(`已派飛 · ${sent} 航點`, `Sent · ${sent} waypoints`)}
          </span>
        )}
        <button className="btn btn-line" onClick={() => download(toKml(plan, file), `${file}.kml`, 'application/vnd.google-earth.kml+xml')}>
          <Icon name="download" />
          {t('航線檔', 'Route file')}
        </button>
      </div>
    </section>
  );
}
