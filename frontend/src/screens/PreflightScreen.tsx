import React, { useMemo, useState } from 'react';
import { DRONES, planRoute } from '../data/flightplan';
import { type Lang, useLang, useT } from '../i18n';
import { Icon } from '../ui/shared';
import { PixelPlayground } from '../ui/PixelPlayground';
import { EventPicker } from './EventPicker';
import { PlanCard, TaixiMap, type TaixiDemo, TrackOverview, md, pad2, useJson, useLaunchPoints, useS2Layer, LaunchNote } from './TaixiMap';
import type { ScreenProps } from './types';

/** Flight days get their own colours so the list and the map read together. */
const DAY_COLOR = ['#F2C14E', '#5FD3A6', '#7FA6FF'];

function downloadCsv(demo: TaixiDemo, lang: Lang) {
  const header = lang === 'zh' ? '順序,航拍日,田區數,面積(公頃),抽穗日範圍,中心經度,中心緯度' : 'Order,Flight day,Fields,Area (ha),Heading dates,Centre lon,Centre lat';
  const body = demo.groups.map((g) => [g.no, g.flightDay, g.fields, g.areaHa, `${g.headingFrom}~${g.headingTo}`, ...g.centre].join(','));
  const blob = new Blob(['﻿' + [header, ...body].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'sar2action-preflight-taixi.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function PreflightScreen({ eventId, onEvent, picking, onChangeEvent }: ScreenProps) {
  const t = useT();
  const demo = useJson<TaixiDemo>('/studio/preflight_demo.json');
  // the first step needs a place: ask which county, unless the user already picked one
  if (!eventId || picking)
    return (
      <>
        <EventPicker initialId={eventId} onPick={onEvent} action={t('進入颱風前航拍 →', 'Open pre-typhoon flights →')} />
        <PixelPlayground />
      </>
    );
  if (demo === null) return <p className="cap" style={{ padding: 24 }}>{t('載入中…', 'Loading…')}</p>;
  if (demo === 'error') return <p className="cap" role="status" style={{ padding: 24 }}>{t('模擬資料載入失敗。', 'The demo data failed to load.')}</p>;
  return <Preflight demo={demo} onChange={onChangeEvent} />;
}

function Preflight({ demo, onChange }: { demo: TaixiDemo; onChange: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const [sel, setSel] = useState<number | null>(null);
  const [drone, setDrone] = useState(DRONES[0]);
  const s2 = useS2Layer('preflight');
  const days = useMemo(() => [...new Set(demo.groups.map((g) => g.flightDay))].sort(), [demo]);
  const dayOf = (no: number | null) => (no == null ? -1 : days.indexOf(demo.groups.find((g) => g.no === no)!.flightDay));
  const lp = useLaunchPoints(demo);
  const launches = lp.launches;
  const plan = useMemo(
    () => (sel == null ? null : planRoute(demo.parcels.filter((p) => p.group === sel).map((p) => p.geometry), launches.get(sel)!, drone)),
    [demo, sel, drone, launches],
  );

  const issued = demo.forecast.issued;
  const closest = new Date(new Date(issued).getTime() + demo.flight.closestHr * 3600e3);
  const reached = demo.counties.filter((c) => c.reached);
  const s = demo.summary;
  const group = demo.groups.find((g) => g.no === sel);

  return (
    <>
      <div className="sheet">
        <TaixiMap
          demo={demo}
          sel={sel}
          onSel={setSel}
          launches={launches}
          plan={plan}
          groupColor={(no) => DAY_COLOR[dayOf(no)]}
          label={t('臺西鄉航拍清單地圖', 'Taixi flight list map')}
          base={s2.base}
          suggested={lp.suggested}
          onMove={lp.move}
          nofly={lp.nofly}
          style={(p) => {
            const day = dayOf(p.group);
            const on = sel == null || p.group === sel;
            return day < 0
              ? { fill: 'none', opacity: 0, stroke: '#BFD0F5', strokeOpacity: 0.45 }
              : { fill: DAY_COLOR[day], opacity: on ? (sel == null ? 0.62 : 0.35) : 0.12, stroke: DAY_COLOR[day], strokeOpacity: on ? 0.95 : 0.3 };
          }}
        />

        <div className="sheet-title">
          PREFLIGHT · YUNLIN-TAIXI
          <div className="sheet-title-row">
            <b>{t('雲林縣 臺西鄉 · 颱風前航拍', 'Taixi, Yunlin · pre-typhoon flights')}</b>
            <span className="sim-tag">{t('模擬颱風資料', 'Simulated typhoon')}</span>
            <button className="btn change-event" onClick={onChange}>
              {t('更換鄉鎮', 'Change township')}
            </button>
          </div>
          {t(`已抽穗水稻田 ${s.headed} 塊 · ${s.groups} 個投放點`, `${s.headed} headed paddies · ${s.groups} launch points`)}
        </div>

        <div className="bp-card overview" style={{ right: 16, top: 16, width: 280 }}>
          <div className="eyebrow">{t('颱風路徑預報 · 七級風暴風範圍', 'Forecast track · 15 m/s wind swath')}</div>
          <TrackOverview demo={demo} tracks={[{ points: demo.forecast.points, color: '#fff' }]} swath={demo.forecast.swath} />
        </div>

        <div className="bp-card" style={{ left: 16, bottom: 16 }}>
          <div className="eyebrow">{t('航拍日 · 已抽穗水稻田', 'Flight day · headed paddies')}</div>
          <div className="legend">
            {days.map((d, i) => (
              <span key={d}>
                <i style={{ background: DAY_COLOR[i] }} />
                {md(d)}
              </span>
            ))}
            <span>
              <svg width="12" height="12" viewBox="-10 -11 20 18" aria-hidden="true">
                <path d="M0,-10 L9,6 L-9,6Z" fill="#000" stroke="#fff" strokeWidth="1.6" />
              </svg>
              {t('投放點', 'Launch point')}
            </span>
            <span>
              <i style={{ background: 'rgba(215,50,42,.45)', outline: '1.5px dashed #FF6B5E' }} />
              {t('禁航區（模擬）', 'No-fly zone (simulated)')}
            </span>
          </div>
          {s2.toggle}
        </div>
      </div>

      <aside className="panel">
        <section className="loss-summary" aria-labelledby="pf-title">
          <div className="eyebrow">{t('中央氣象署路徑預報 · 模擬資料', 'CWA track forecast · simulated')}</div>
          <h2 id="pf-title" className="h3">
            {t(demo.forecast.name)} · {t('預報', 'issued')} {md(issued)} {issued.slice(11, 16)}
          </h2>
          <p className="loss-line">
            {t('最接近臺灣 ', 'Closest ')}
            <b>
              {closest.getMonth() + 1}/{closest.getDate()}
            </b>
          </p>
          <p className="loss-line">
            {t('航拍期間 ', 'Flights ')}
            <b>
              {md(demo.flight.start)}–{md(demo.flight.end)}
            </b>
          </p>
          <p className="cap" style={{ margin: 0 }}>
            {t('可能經過：', 'May reach: ')}
            {reached.map((c) => t(c.name)).join(lang === 'zh' ? '、' : ', ')}
          </p>
        </section>

        {group && plan ? (
          <PlanCard
            title={`${t('第', 'Group ')}${pad2(group.no)}${t(' 群', '')} · ${md(group.flightDay)} · ${group.fields} ${t('塊田', 'fields')}`}
            plan={plan}
            drone={drone}
            onDrone={setDrone}
            onBack={() => setSel(null)}
            note={<LaunchNote key={group.no} check={lp.check(group.no)} onReset={() => lp.reset(group.no)} onConfirm={() => lp.confirm(group.no)} />}
          />
        ) : (
          <>
            <div className="panel-head" style={{ paddingBottom: 8 }}>
              <div className="eyebrow">{t('Flight list · 依公所出發順序', 'Flight list · from the township office')}</div>
              <h2 className="h2">{t('航拍清單', 'Flight list')}</h2>
            </div>
            <div className="list" role="listbox" aria-label={t('航拍清單', 'Flight list')}>
              {demo.groups.map((g) => (
                <div key={g.no} className="row" role="option" aria-selected={g.no === sel} onClick={() => setSel(g.no)}>
                  <i style={{ width: 10, height: 34, flex: 'none', background: DAY_COLOR[days.indexOf(g.flightDay)] }} aria-hidden="true" />
                  <div className="grow">
                    <div className="id">
                      {t('第', 'Group ')}
                      {pad2(g.no)}
                      {t(' 群', '')} · {md(g.flightDay)}
                    </div>
                    <div className="meta">
                      {g.fields} {t('塊田', 'fields')} · {g.areaHa} {t('公頃', 'ha')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="panel-foot">
          <button className="btn btn-cut btn-block" onClick={() => downloadCsv(demo, lang)}>
            <Icon name="download" />
            {t('匯出航拍清單 CSV', 'Export flight list CSV')}
          </button>
        </div>
      </aside>
    </>
  );
}
