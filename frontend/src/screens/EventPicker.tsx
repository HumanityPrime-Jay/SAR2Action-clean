import React, { useState } from 'react';
import { COUNTIES, EVENTS, REGIONS, type RegionKey } from '../data/events';
import { TOWNS } from '../data/towns';
import { useLang, useT } from '../i18n';

interface Props {
  initialId: string | null;
  onPick: (id: string) => void;
  /** Button that opens the screen behind the picker, e.g. 進入颱風前航拍 →. */
  action: string;
}

/**
 * Which township to look at: region → county → township. Asked on 颱風前航拍, before any typhoon has hit, so it asks for a
 * place, not a disaster; the place's data (and, after a typhoon, its event) opens. App keeps the choice for every screen.
 */
export function EventPicker({ initialId, onPick, action }: Props) {
  const t = useT();
  const { lang } = useLang();
  const initial = EVENTS.find((e) => e.id === initialId);
  const [region, setRegion] = useState<RegionKey | ''>(initial?.region ?? '');
  const [county, setCounty] = useState(initial?.county.zh ?? '');
  const [town, setTown] = useState(initial?.town.zh ?? '');
  const counties = COUNTIES.filter((c) => c.region === region);
  const towns = TOWNS[county] ?? [];
  // townships the app has data for
  const ready = (zh: string) => EVENTS.find((e) => e.county.zh === county && e.town.zh === zh);
  const chosen = ready(town);

  return (
    <div className="picker">
      <div className="picker-head">
        <span className="eyebrow">{t('STEP 1 · 選擇鄉鎮', 'STEP 1 · CHOOSE A TOWNSHIP')}</span>
        <h1 className="h1">{t('要查看哪一個鄉鎮？', 'Which township do you want to look at?')}</h1>
      </div>

      <div className="picker-steps">
        <label className="picker-field box">
          <span className="no mono">01</span>
          <span className="lbl">{t('地區', 'Region')}</span>
          <select
            value={region}
            onChange={(e) => {
              setRegion(e.target.value as RegionKey);
              setCounty('');
              setTown('');
            }}
          >
            <option value="" disabled>
              {t('請選擇地區', 'Choose a region')}
            </option>
            {REGIONS.map((r) => (
              <option key={r.key} value={r.key}>
                {t(r.label)}
              </option>
            ))}
          </select>
        </label>

        <span className="picker-arrow" aria-hidden="true">
          →
        </span>

        <label className={`picker-field box${region ? '' : ' off'}`}>
          <span className="no mono">02</span>
          <span className="lbl">{t('縣市', 'County')}</span>
          <select
            value={county}
            disabled={!region}
            onChange={(e) => {
              const c = e.target.value;
              setCounty(c);
              // one township with data in the county: take it
              const have = EVENTS.filter((ev) => ev.county.zh === c);
              setTown(have.length === 1 ? have[0].town.zh : '');
            }}
          >
            <option value="" disabled>
              {region ? t('請選擇縣市', 'Choose a county') : t('請先選擇地區', 'Choose a region first')}
            </option>
            {counties.map((c) => (
              <option key={c.name.zh} value={c.name.zh}>
                {t(c.name)}
              </option>
            ))}
          </select>
        </label>

        <span className="picker-arrow" aria-hidden="true">
          →
        </span>

        <label className={`picker-field box${county ? '' : ' off'}`}>
          <span className="no mono">03</span>
          <span className="lbl">{t('鄉鎮市區', 'Township')}</span>
          <select value={town} disabled={!county} onChange={(e) => setTown(e.target.value)}>
            <option value="" disabled>
              {county ? t('請選擇鄉鎮', 'Choose a township') : t('請先選擇縣市', 'Choose a county first')}
            </option>
            {towns.map((tw) => (
              <option key={tw.zh} value={tw.zh} disabled={!ready(tw.zh)}>
                {t(tw)}
                {!ready(tw.zh) && t('（尚無資料）', ' (no data yet)')}
              </option>
            ))}
          </select>
        </label>
      </div>

      {chosen && (
        <>
          <div className="picker-summary">
            <div>
              <b>{lang === 'zh' ? `${chosen.county.zh} ${chosen.town.zh}` : `${chosen.town.en}, ${chosen.county.en}`}</b>
            </div>
          </div>

          <div className="picker-actions">
            <button className="btn btn-primary" onClick={() => chosen && onPick(chosen.id)}>
              {action}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
