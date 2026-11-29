import React, { useMemo, useRef, useState } from 'react';
import { type LodgingClass, analysePhoto } from '../api/drone';
import { type FieldGeometry, type LngLat, PARCELS, polygonRings } from '../data/champi';
import { DRONES, planRoute } from '../data/flightplan';
import { type Text, useLang, useT } from '../i18n';
import { Icon } from '../ui/shared';
import { type ForecastPoint, PlanCard, TaixiMap, type TaixiDemo, TrackOverview, md, pad2, useJson, useLaunchPoints, useS2Layer, LaunchNote } from './TaixiMap';
import type { ScreenProps } from './types';

/** Built by scripts/build_postflight_demo.py: simulated track update. */
interface After {
  forecast: {
    issued: string;
    points: ForecastPoint[];
    swath: FieldGeometry;
    added: string[];
    dropped: string[];
  };
}
/** Lodged share of each radar candidate, from the photo it is paired with in 田區比對 (scripts/build_compare_photos.py). */
type Matches = Record<string, { lodged: number }>;

/** Fields within this of a launch point: the drone stays in the officer's sight (as in build_preflight_demo.py). */
const VLOS_KM = 0.8;
const centreOf = (g: FieldGeometry): LngLat => {
  const pts = polygonRings(g).flat(2);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
};
const km = (a: LngLat, b: LngLat) => Math.hypot((a[0] - b[0]) * 101.9, (a[1] - b[1]) * 110.6);

/**
 * 颱風後航拍 flies only what radar screening flagged: the candidate fields of 雷達初篩, grouped by launch point
 * (nearest first from the township office). The other Taixi paddies stay on the map as context.
 */
function radarDemo(demo: TaixiDemo, matches: Matches): TaixiDemo {
  const groups: { centre: LngLat; ids: string[] }[] = [];
  const byDistance = [...PARCELS].sort((a, b) => km(centreOf(a.geometry), demo.office.lonlat) - km(centreOf(b.geometry), demo.office.lonlat));
  for (const p of byDistance) {
    const c = centreOf(p.geometry);
    const g = groups.find((g) => km(g.centre, c) <= VLOS_KM);
    if (g) g.ids.push(p.id);
    else groups.push({ centre: c, ids: [p.id] });
  }
  const groupOf = new Map(groups.flatMap((g, i) => g.ids.map((id) => [id, i + 1] as const)));
  return {
    ...demo,
    // the candidates are in the 颱風前航拍 list too (build_preflight_demo.py); here they are the only ones flown
    parcels: demo.parcels.map((p) => ({ ...p, group: groupOf.get(p.id) ?? null })),
    groups: groups.map((g, i) => ({
      no: i + 1,
      fields: g.ids.length,
      areaHa: PARCELS.filter((p) => g.ids.includes(p.id)).reduce((s, p) => s + p.areaHa, 0),
      headingFrom: '',
      headingTo: '',
      centre: g.centre,
      flightDay: '',
    })),
  };
}

interface Shot {
  id: string;
  name: string;
  lodgedHa: number | null;
  photo: string;
  overlay: string;
}

const DIR = '/studio/postflight/';
const RED = '#E62828';
const LEGEND: { label: Text; color: string }[] = [
  { label: { zh: '倒伏水稻', en: 'Lodged rice' }, color: RED },
  { label: { zh: '正常水稻', en: 'Standing rice' }, color: '#2ECC71' },
  { label: { zh: '耕地', en: 'Arable land' }, color: '#AA6E3C' },
  { label: { zh: '道路', en: 'Road' }, color: '#A0A0A0' },
];

export function PostflightScreen(_: ScreenProps) {
  const t = useT();
  const demo = useJson<TaixiDemo>('/studio/preflight_demo.json');
  const after = useJson<After>(`${DIR}postflight_demo.json`);
  const matches = useJson<Matches>(`${DIR}compare_match.json`);
  if (demo === null || after === null || matches === null)
    return (
      <p className="cap" style={{ padding: 24 }}>
        {t('載入中…', 'Loading…')}
      </p>
    );
  if (demo === 'error' || after === 'error' || matches === 'error')
    return (
      <p className="cap" role="status" style={{ padding: 24 }}>
        {t('模擬資料載入失敗。', 'The demo data failed to load.')}
      </p>
    );
  return <Postflight base={demo} after={after} matches={matches} />;
}

function Postflight({ base, after, matches }: { base: TaixiDemo; after: After; matches: Matches }) {
  const demo = useMemo(() => radarDemo(base, matches), [base, matches]);
  const lodging = useMemo(() => Object.fromEntries(Object.entries(matches).map(([id, m]) => [id, m.lodged])) as Record<string, number>, [matches]);
  const t = useT();
  const { lang } = useLang();
  const [sel, setSel] = useState<number | null>(null);
  const [shotId, setShotId] = useState<string | null>(null);
  const [drone, setDrone] = useState(DRONES[0]);
  const [uploads, setUploads] = useState<Shot[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [alertOpen, setAlertOpen] = useState(true);
  const s2 = useS2Layer('postflight');
  const input = useRef<HTMLInputElement>(null);
  const lp = useLaunchPoints(demo);
  const launches = lp.launches;

  // fields radar flagged, by group, with the lodged area the drone photos give
  const groups = useMemo(
    () =>
      demo.groups
        .map((g) => {
          const fields = demo.parcels.filter((p) => p.group === g.no);
          return {
            ...g,
            flagged: fields,
            lodgedHa: fields.reduce((s, p) => s + p.areaHa * lodging[p.id], 0),
          };
        })
        .filter((g) => g.flagged.length),
    [demo, lodging],
  );
  const group = groups.find((g) => g.no === sel) ?? null;
  const plan = useMemo(
    () =>
      group
        ? planRoute(
            group.flagged.map((p) => p.geometry),
            launches.get(group.no)!,
            drone,
          )
        : null,
    [group, drone, launches],
  );

  // only uploaded photos open here; the per-field photo comparison lives in 田區比對
  const shot = uploads.find((s) => s.id === shotId) ?? null;

  const lodged = groups.reduce((s, g) => s + g.lodgedHa, 0);
  const headedHa = demo.summary.headedHa;
  const flagged = groups.reduce((s, g) => s + g.flagged.length, 0);
  const sep = lang === 'zh' ? '、' : ', ';

  const upload = (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setFailed(false);
    analysePhoto(file)
      .then((r) => {
        const id = `upload-${Date.now()}`;
        setUploads((u) => [
          ...u,
          {
            id,
            name: file.name,
            lodgedHa: r.area_ha?.lodging ?? null,
            photo: r.photo,
            overlay: r.overlay,
          },
        ]);
        setShotId(id);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };

  return (
    <>
      <div
        className="sheet drone-sheet"
        onDragOver={(ev) => ev.preventDefault()}
        onDrop={(ev) => {
          ev.preventDefault();
          upload(ev.dataTransfer.files[0]);
        }}
      >
        {shot ? (
          <div className="drone-pair">
            <figure>
              <figcaption>{t('原始照片', 'Photo')}</figcaption>
              <div className="drone-frame">
                <img src={shot.photo} alt={t('原始照片', 'Photo')} />
              </div>
            </figure>
            <figure>
              <figcaption>{t('倒伏辨識', 'Lodging')}</figcaption>
              <div className="drone-frame">
                <img src={shot.photo} alt="" />
                <img className="drone-overlay" src={shot.overlay} alt={t('倒伏辨識', 'Lodging')} />
              </div>
            </figure>
          </div>
        ) : (
          <TaixiMap
            demo={{ ...demo, groups }}
            sel={sel}
            onSel={setSel}
            launches={launches}
            plan={plan}
            groupColor={() => RED}
            label={t('臺西鄉倒伏地圖', 'Taixi lodging map')}
            base={s2.base}
            suggested={lp.suggested}
            onMove={lp.move}
            nofly={lp.nofly}
            style={(p) => {
              const share = lodging[p.id];
              const on = sel == null || p.group === sel;
              return share == null
                ? {
                    fill: 'none',
                    opacity: 0,
                    stroke: '#BFD0F5',
                    strokeOpacity: 0.35,
                  }
                : {
                    fill: RED,
                    opacity: (0.15 + Math.min(share, 0.5) * 1.5) * (on ? 1 : 0.3),
                    stroke: RED,
                    strokeOpacity: on ? 0.9 : 0.3,
                  };
            }}
          />
        )}

        <div className="sheet-title">
          POSTFLIGHT · YUNLIN-TAIXI
          <div className="sheet-title-row">
            <b>{shot ? shot.name : t('雲林縣 臺西鄉 · 颱風後航拍', 'Taixi, Yunlin · post-typhoon flights')}</b>
            <span className="sim-tag">{t('模擬颱風資料', 'Simulated typhoon')}</span>
          </div>
          {!shot && t(`疑似受災水稻田 ${flagged} 塊 · ${groups.length} 個投放點`, `${flagged} flagged paddies · ${groups.length} launch points`)}
        </div>

        {!shot && alertOpen && (
          <div className="bp-card overview track-alert" style={{ right: 16, top: 16, width: 280 }} role="status">
            <div className="track-alert-head">
              <b>{t('颱風路線已更新', 'Track updated')}</b>
              <button className="link" onClick={() => setAlertOpen(false)} aria-label={t('關閉', 'Close')}>
                ×
              </button>
            </div>
            <div className="eyebrow">
              {t('預報', 'Issued')} {md(after.forecast.issued)} {after.forecast.issued.slice(11, 16)}
            </div>
            <TrackOverview
              demo={demo}
              swath={after.forecast.swath}
              tracks={[
                {
                  points: demo.forecast.points,
                  color: '#BFD0F5',
                  dashed: true,
                },
                { points: after.forecast.points, color: '#fff' },
              ]}
            />
            {after.forecast.added.length > 0 && (
              <p className="track-alert-line">
                {t('新增：', 'Now reaches: ')}
                <b>{after.forecast.added.join(sep)}</b>
              </p>
            )}
            {after.forecast.dropped.length > 0 && (
              <p className="track-alert-line">
                {t('不再經過：', 'No longer: ')}
                {after.forecast.dropped.join(sep)}
              </p>
            )}
          </div>
        )}

        <div className="bp-card" style={{ left: 16, bottom: 16 }}>
          {shot ? (
            <>
              <div className="legend">
                {LEGEND.map((c) => (
                  <span key={c.color}>
                    <i style={{ background: c.color }} />
                    {t(c.label)}
                  </span>
                ))}
              </div>
              <button className="btn btn-line" style={{ marginTop: 10, minHeight: 36 }} onClick={() => setShotId(null)}>
                <Icon name="back" />
                {t('回到地圖', 'Back to the map')}
              </button>
            </>
          ) : (
            <>
              <div className="eyebrow">{t('倒伏比例', 'Lodged share')}</div>
              <div className="legend">
                {[0.05, 0.2, 0.5].map((v) => (
                  <span key={v}>
                    <i style={{ background: RED, opacity: 0.15 + v * 1.5 }} />
                    {Math.round(v * 100)}%
                  </span>
                ))}
                <span>
                  <svg width="12" height="12" viewBox="-10 -11 20 18" aria-hidden="true">
                    <path d="M0,-10 L9,6 L-9,6Z" fill="#000" stroke={RED} strokeWidth="1.6" />
                  </svg>
                  {t('投放點', 'Launch point')}
                </span>
              </div>
              {s2.toggle}
            </>
          )}
        </div>
      </div>

      <aside className="panel">
        <section className="loss-summary" aria-labelledby="pf2-title">
          <div className="eyebrow">{t('EffiRLD 語意分割', 'EffiRLD segmentation')}</div>
          <h2 id="pf2-title" className="h3">
            {t('臺西鄉 倒伏結果', 'Taixi lodging')}
          </h2>
          <p className="loss-line">
            {t('倒伏總面積 ', 'Lodged in total ')}
            <b>
              {lodged.toFixed(1)} {t('公頃', 'ha')}
            </b>
          </p>
          <p className="loss-line">
            {t('佔已抽穗水稻 ', 'Of headed rice ')}
            <b>{((lodged / headedHa) * 100).toFixed(1)}%</b>
          </p>
        </section>

        {group && plan ? (
          <>
            <PlanCard
              title={`${t('第', 'Group ')}${pad2(group.no)}${t(' 群', '')} · ${group.flagged.length} ${t('塊田', 'fields')} · ${t('倒伏', 'lodged')} ${group.lodgedHa.toFixed(1)} ${t('公頃', 'ha')}`}
              plan={plan}
              drone={drone}
              onDrone={setDrone}
              onBack={() => setSel(null)}
              note={<LaunchNote key={group.no} check={lp.check(group.no)} onReset={() => lp.reset(group.no)} onConfirm={() => lp.confirm(group.no)} />}
            />
          </>
        ) : (
          <>
            <div className="list" role="listbox" aria-label={t('疑似受災田區', 'Flagged groups')}>
              {uploads.map((x) => (
                <div key={x.id} className="row" role="option" aria-selected={x.id === shotId} onClick={() => setShotId(x.id)}>
                  <img className="drone-thumb" src={x.photo} alt="" />
                  <div className="grow">
                    <div className="id">{x.name}</div>
                    <div className="meta">{x.lodgedHa != null ? `${t('倒伏', 'Lodged')} ${x.lodgedHa.toFixed(2)} ${t('公頃', 'ha')}` : t('上傳照片', 'Uploaded')}</div>
                  </div>
                </div>
              ))}
              {[...groups]
                .sort((a, b) => b.lodgedHa - a.lodgedHa)
                .map((g) => (
                  <div key={g.no} className="row" role="option" aria-selected={g.no === sel} onClick={() => setSel(g.no)}>
                    <i
                      style={{
                        width: 10,
                        height: 34,
                        flex: 'none',
                        background: RED,
                        opacity: 0.25 + Math.min(g.lodgedHa / g.areaHa, 0.5) * 1.5,
                      }}
                      aria-hidden="true"
                    />
                    <div className="grow">
                      <div className="id">
                        {t('第', 'Group ')}
                        {pad2(g.no)}
                        {t(' 群', '')}
                      </div>
                      <div className="meta">
                        {t('倒伏', 'Lodged')} {g.lodgedHa.toFixed(1)} {t('公頃', 'ha')} · {g.flagged.length} {t('塊田', 'fields')}
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}

        <div className="panel-foot">
          <p className="cap" style={{ margin: 0 }}>
            {t('照片：中興大學資料集（CC BY 4.0）', 'Photos: NCHU dataset (CC BY 4.0)')}
          </p>
          {failed && (
            <p className="cap" role="status" style={{ margin: 0 }}>
              {t('辨識失敗，請換一張照片', 'Could not read that photo')}
            </p>
          )}
          <input ref={input} type="file" accept="image/jpeg,image/png,image/tiff,.tif,.tiff" hidden onChange={(ev) => upload(ev.target.files?.[0])} />
          <button className="btn btn-primary btn-block" onClick={() => input.current?.click()} disabled={busy}>
            <Icon name="postflight" />
            {busy ? t('辨識中…', 'Analysing…') : t('上傳航拍照片', 'Upload drone photos')}
          </button>
        </div>
      </aside>
    </>
  );
}
