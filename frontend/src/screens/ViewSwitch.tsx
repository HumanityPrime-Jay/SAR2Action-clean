import React from 'react';
import { headGrid, spritePaths } from '../mascot/sprites';
import { useT } from '../i18n';
import type { AnswerView } from './AuthorityAnswer';

/** Pixel head of the farmer or the association officer, cropped to the head. */
const HEAD_BOX = { farmer: { box: '0 0 16 10', w: 22, h: 14 }, officer: { box: '3 1.5 10 9', w: 18, h: 16 } } as const;
const HEADS = { farmer: spritePaths(headGrid('farmer')), officer: spritePaths(headGrid('officer')) };

function ViewHead({ who }: { who: 'farmer' | 'officer' }) {
  return (
    <svg viewBox={HEAD_BOX[who].box} width={HEAD_BOX[who].w} height={HEAD_BOX[who].h} aria-hidden="true" shapeRendering="crispEdges">
      {HEADS[who].map((p) => (
        <path key={p.fill} fill={p.fill} d={p.d} />
      ))}
    </svg>
  );
}

/** 農民 ↔ 農政 switch in the top bar: who the answers are written for. */
export function ViewSwitch({ view, onView }: { view: AnswerView; onView: (v: AnswerView) => void }) {
  const t = useT();
  return (
    <div className="view-switch">
      <span aria-hidden="true" onClick={() => onView('farmer')}>
        {t('農民', 'Farmer')}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={view === 'authority'}
        aria-label={t('農政專業模式', 'Authority view')}
        onClick={() => onView(view === 'authority' ? 'farmer' : 'authority')}
      >
        <span className="knob">
          <ViewHead who={view === 'authority' ? 'officer' : 'farmer'} />
        </span>
      </button>
      <span aria-hidden="true" onClick={() => onView('authority')}>
        {t('農政', 'Authority')}
      </span>
    </div>
  );
}
