import React, { useEffect, useRef, useState } from 'react';
import { type AuthorityReply, authorityChat } from '../api/authorityAgent';
import { logAnswer } from '../api/me';
import { type TwAgroReliefCatalog, fetchReliefCatalog } from '../api/tw05';
import { CASE, OFFICIAL_LOSS, type Parcel, parcelById } from '../data/champi';
import { type CropKey, type FarmerInfo, cropName } from '../data/farmer';
import { SUGGESTED_QUESTIONS, formatDb } from '../demo/fields';
import { useMascotCue } from '../mascot/Mascot';
import { type Lang, type Text, useLang, useT } from '../i18n';
import { useMe } from '../ui/Account';
import { Earth, Icon } from '../ui/shared';
import { AuthorityAnswer } from './AuthorityAnswer';
import { EventPicker } from './EventPicker';
import { FarmerCard } from './FarmerCard';
import type { ScreenProps } from './types';

interface Message {
  role: 'user' | 'bot';
  text: string;
  pending?: boolean;
  /** The agent could not answer; nothing is made up in its place. */
  error?: boolean;
  /** Authority-mode reply, shown in the farmer or authority view. */
  authority?: AuthorityReply;
}

/** Render "[1]" style citation markers as superscripts. */
function withCitations(text: string) {
  return text.split(/(\[\d+\])/g).map((part, i) => (/^\[\d+\]$/.test(part) ? <sup key={i}>{part}</sup> : part));
}

const CITATIONS: { title: Text; url?: string }[] = [
  { title: { zh: `SAR 調查報告 ${CASE.id}`, en: `SAR investigation ${CASE.id}` } },
  {
    title: { zh: `農業部災損統計（${OFFICIAL_LOSS.date}）`, en: `MOA loss report (${OFFICIAL_LOSS.date})` },
    url: OFFICIAL_LOSS.url,
  },
  { title: { zh: '農業天然災害救助辦法', en: 'Agricultural Natural Disaster Relief Regulations' } },
];

function initialMessages(parcel: Parcel, lang: Lang): Message[] {
  if (lang === 'en') {
    return [
      { role: 'user', text: `Was ${parcel.id} damaged by Typhoon Champi? Can I apply for relief?` },
      {
        role: 'bot',
        text: `Radar shows ${formatDb(parcel.preToPost)} on ${parcel.id}, but 2025 looked similar, so it may not be the typhoon.[1]\n\nRelief depends on the announcement and a site inspection.[3]`,
      },
    ];
  }
  return [
    { role: 'user', text: `${parcel.id} 這次薔琵颱風有受損嗎？可以申請補助嗎？` },
    {
      role: 'bot',
      text: `${parcel.id} 颱風前後雷達變化 ${formatDb(parcel.preToPost)}，但去年同期也差不多，不一定是颱風造成的。[1]\n\n能不能申請救助，要看公告和現場勘查。[3]`,
    },
  ];
}

/**
 * Relief-schedule item (附表二) for a registered crop. Crops that span several items (corn, vegetables,
 * other) have none.
 */
const CROP_ITEM: Partial<Record<CropKey, string>> = {
  garlic: 'veg_6',
  peanut: 'grains_3_peanut_sweetpotato',
  sweet_potato: 'grains_3_peanut_sweetpotato',
  rice: 'unannounced_other_crop',
};

/** Announcement text without its money figures: the assistant does not quote amounts. */
const withoutMoney = (s: string) => s.replace(/每公頃\s*[\d,]+\s*元[，,]?\s*/g, '').replace(/（）/g, '');


export function AssistScreen({ selectedId, go, farmer, eventId, onEvent, picking, onChangeEvent, onFarmer, savedFarmers, view }: ScreenProps) {
  const t = useT();
  const field = parcelById(selectedId);
  if (!field) return <p role="status">Taixi field not found</p>;
  // a farmer comes straight here from the home page, so the county is asked here
  if (view === 'farmer' && (!eventId || picking))
    return <EventPicker initialId={eventId} onPick={onEvent} action={t('進入補助助手 →', 'Open the relief assistant →')} />;
  return (
    <Assistant
      key={field.id}
      field={field}
      go={go}
      farmer={farmer}
      eventId={eventId}
      onFarmer={onFarmer}
      savedFarmers={savedFarmers}
      view={view}
      onChangeEvent={onChangeEvent}
    />
  );
}

function Assistant({
  field,
  go,
  farmer,
  eventId,
  onFarmer,
  savedFarmers,
  view,
  onChangeEvent,
}: Pick<ScreenProps, 'go' | 'farmer' | 'eventId' | 'onFarmer' | 'savedFarmers' | 'view' | 'onChangeEvent'> & { field: Parcel }) {
  const t = useT();
  const { lang } = useLang();
  const [messages, setMessages] = useState<Message[]>(() => initialMessages(field, lang));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const cue = useMascotCue();
  const msgsRef = useRef<HTMLDivElement>(null);
  const inflight = useRef<AbortController | null>(null);

  // Relief items (附表二) and the Yunlin announcements: which item the crop falls under, and the deadline. No money figures here.
  const [catalog, setCatalog] = useState<TwAgroReliefCatalog | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const me = useMe();

  useEffect(() => {
    let live = true;
    fetchReliefCatalog()
      .then((c) => live && setCatalog(c))
      .catch(() => live && setCatalogFailed(true));
    return () => {
      live = false;
    };
  }, []);


  // A new field, crop or language starts a new conversation.
  useEffect(() => {
    inflight.current?.abort();
    setBusy(false);
    setMessages(initialMessages(field, lang));
  }, [field, farmer, lang]);

  useEffect(() => {
    const el = msgsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => () => inflight.current?.abort(), []);

  /** `shown` is what the chat displays; `sent` is what the agent receives (Chinese skips a translation step). */
  const ask = async (shown: string, sent = shown) => {
    if (!shown.trim() || busy) return;
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setBusy(true);
    cue('think');
    setMessages((m) => [...m, { role: 'user', text: shown }, { role: 'bot', text: t('助手查詢法規中…', 'Checking the regulations…'), pending: true }]);
    let answer: Message;
    try {
      const r = await authorityChat({ message: sent, field_id: field.id, crop: farmer ? cropName(farmer, 'zh') : undefined, lang }, ctrl.signal);
      answer = { role: 'bot', text: '', authority: r };
      cue('happy');
      if (me) logAnswer({ field_id: field.id, view, lang, question: shown, reply: r }).catch(() => {});
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      cue('sorry');
      answer = { role: 'bot', error: true, text: t('現在連不上，請稍後再試。', "Can't connect right now. Please try again later.") };
    }
    if (inflight.current !== ctrl) return;
    inflight.current = null;
    setBusy(false);
    setMessages((m) => [...m.slice(0, -1), answer]);
  };

  // the farmer's crop, matched to its schedule item: is it on the announcement?
  const cropItem = catalog?.items.find((i) => i.item_id === (farmer && CROP_ITEM[farmer.crop]));

  return (
    <>
      <div className="chat">
        <div className="chat-head" style={{ flexWrap: 'wrap', gap: 10 }}>
          <Earth size={34} />
          <h1 className="h3" style={{ margin: 0, flex: 1, minWidth: 160 }}>
            {t('補助助手', 'Relief assistant')}
          </h1>
          <span className="event" style={{ padding: '5px 9px' }}>
            <span>FIELD</span>
            <b>{field.id}</b>
          </span>
          {view === 'farmer' && (
            <button className="btn change-event" onClick={onChangeEvent}>
              {t('更換鄉鎮', 'Change township')}
            </button>
          )}
        </div>

        <div className="msgs" ref={msgsRef} aria-live="polite">
          {messages.map((m, i) =>
            m.pending ? (
              <div key={i} className="msg typing">
                {m.text}
              </div>
            ) : m.error ? (
              <div key={i} className="msg bot error" role="alert">
                <span className="eyebrow">{t('AGENT 無法使用', 'AGENT UNAVAILABLE')}</span>
                {m.text}
              </div>
            ) : (
              <div key={i} className={`msg ${m.role}`}>
                {m.authority ? <AuthorityAnswer reply={m.authority} view={view} farmer={farmer} /> : m.role === 'bot' ? withCitations(m.text) : m.text}
                {m.role === 'bot' && !m.authority && (
                  <div className="cites">
                    {CITATIONS.map((c, k) => (
                      <span key={c.title.zh}>
                        [{k + 1}] {t(c.title)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
        </div>

        <div className="suggest">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button key={q.key} disabled={busy} onClick={() => ask(t(q.text), q.text.zh)}>
              {t(q.text)}
            </button>
          ))}
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
            setDraft('');
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('現金救助的門檻是多少？', 'What is the threshold for cash relief?')}
            autoComplete="off"
            aria-label={t('輸入問題', 'Your question')}
          />
          <button className="send" aria-label={t('送出', 'Send')} disabled={!draft.trim() || busy}>
            <Icon name="send" />
          </button>
        </form>
      </div>

      <aside className="panel">
        <div className="panel-head">
          <div className="eyebrow">Relief</div>
          <h2 className="h3">{t('救助公告', 'Relief announcements')}</h2>
        </div>

        {/* farmers say what they grow here; the answers use it, and the panel says whether the crop is on the announcement */}
        {view === 'farmer' && eventId && <FarmerCard eventId={eventId} farmer={farmer} saved={savedFarmers} onFarmer={onFarmer} />}

        {view === 'farmer' && farmer && cropItem && (
          <p className={`crop-on${cropItem.announced_in_yunlin_11510 ? ' yes' : ''}`} role="note">
            <b>
              {cropName(farmer, lang)}
              {cropItem.announced_in_yunlin_11510 ? t('：有列入公告', ': on the announcement') : t('：未列入本次公告', ': not on this announcement')}
            </b>
            {cropItem.display_name}
          </p>
        )}

        <div className="eyebrow" style={{ padding: '14px 20px 4px' }}>
          {t('目前的救助公告', 'Current relief announcements')}
        </div>
        {catalogFailed && (
          <p className="cap" role="status" style={{ padding: '0 20px' }}>
            {t('公告資料連不上', 'Announcements unavailable')}
          </p>
        )}
        {(catalog?.announcements ?? []).map((a) => (
          <div key={a.doc_id} className="notice">
            <span className={`notice-state${a.expired_as_of_reference_date ? '' : ' open'}`}>{a.expired_as_of_reference_date ? t('已截止', 'Closed') : t('受理中', 'Open')}</span>
            {a.disaster_event && <b>{a.disaster_event}</b>}
            <span className="mono">
              {t('受理', 'Applications')} {a.application_start_iso ?? ''} – {a.application_end_iso}
            </span>
            {a.applicable_items_text && <span>{withoutMoney(a.applicable_items_text)}</span>}
            {a.official_url && (
              <a className="link" href={a.official_url} target="_blank" rel="noreferrer">
                {t('公告原文', 'Original notice')}
              </a>
            )}
          </div>
        ))}

        <div className="eyebrow" style={{ padding: '8px 20px 4px' }}>
          {t('References 引用來源', 'References')}
        </div>
        {CITATIONS.map((c, k) => (
          <div key={c.title.zh} className="src">
            <span className="mono">[{k + 1}]</span>
            <span>
              {c.url ? (
                <a className="link" href={c.url} target="_blank" rel="noreferrer">
                  {t(c.title)}
                </a>
              ) : (
                t(c.title)
              )}
            </span>
          </div>
        ))}

        <div style={{ flex: 1 }} />
        <div className="panel-foot">
          <button className="btn btn-line btn-block" onClick={() => go('compare')}>
            {t('← 回到田區比對', '← Back to field compare')}
          </button>
        </div>
      </aside>
    </>
  );
}
