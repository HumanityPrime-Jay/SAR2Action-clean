import React, { forwardRef, useImperativeHandle } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { CompareScreen } from '../screens/CompareScreen';
import { AssistScreen } from '../screens/AssistScreen';

// jsdom has no WebGL: stand in for the MapLibre globe, recording fly-to calls.
const flyToTaiwan = vi.fn(() => Promise.resolve());
vi.mock('../ui/Globe', () => ({
  default: forwardRef(function GlobeStub(_props: { borders: boolean }, ref) {
    useImperativeHandle(ref, () => ({ flyToTaiwan }));
    return <div data-testid="globe" />;
  }),
}));

class ResizeObserverStub {
  observe() {}
  disconnect() {}
}

/** On 颱風前航拍, choose 中部 → 雲林縣 (its one event, 薔琵颱風, is taken). */
function pickChampi() {
  fireEvent.click(screen.getByRole('button', { name: '颱風前航拍' }));
  const pre = screen.getByRole('region', { name: '颱風前航拍' });
  fireEvent.change(within(pre).getByRole('combobox', { name: /地區/ }), { target: { value: 'central' } });
  fireEvent.change(within(pre).getByRole('combobox', { name: /縣市/ }), { target: { value: '雲林縣' } });
  fireEvent.click(within(pre).getByRole('button', { name: /進入颱風前航拍/ }));
  return pre;
}

/** In 補助助手, say I am a farmer growing garlic. */
function farmGarlic() {
  asFarmer();
  fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
  const assist = screen.getByRole('region', { name: '補助助手' });
  fireEvent.click(within(assist).getByRole('checkbox', { name: /我是農民/ }));
  fireEvent.change(within(assist).getByRole('combobox', { name: /這塊田種的作物/ }), { target: { value: 'garlic' } });
  fireEvent.click(within(assist).getByRole('button', { name: '套用' }));
  return assist;
}

/** 我是農民 is only in the farmer view. */
function asFarmer() {
  const sw = screen.getByRole('switch', { name: '農政專業模式' });
  if (sw.getAttribute('aria-checked') === 'true') fireEvent.click(sw);
}

/** A registered farmer sees only 首頁 and 補助助手; switch the top bar to 農政 to reach the other screens. */
function asAuthority() {
  const sw = screen.getByRole('switch', { name: '農政專業模式' });
  if (sw.getAttribute('aria-checked') === 'false') fireEvent.click(sw);
}

/** Pick Champi, register garlic, then open the damage map as the authority. */
function openChampiMap() {
  pickChampi();
  farmGarlic();
  asAuthority();
  fireEvent.click(screen.getByRole('button', { name: '雷達初篩' }));
  return screen.getByRole('region', { name: '雷達初篩' });
}

const ARTICLE_12 = '農業天然災害現金救助除第十二條之二規定情形外，其作業程序及辦理期限如下：';

/** An authority-mode reply shaped like `POST /api/agent/chat`, trimmed to what the assistant reads. */
function authorityReply() {
  return {
    mode: 'AUTHORITY',
    field_id: 'YL-CAND-01',
    summary: '【科學觀測】YL-CAND-01 於警報前至警報期間之 Sentinel-1 VH 中位數變化為 +4.019 dB（狀態：OBSERVED）。',
    scientific_evidence: {
      crop_damage_confirmed: false,
      vh_change: { status: 'OBSERVED', median_change_db: 4.01907, pre_median_db: -29.77, warning_median_db: -25.76, post_median_db: -29.26 },
      sar_quality: { qa_passed: true, valid_pixels: 60, valid_coverage_ratio: 1 },
      spatial_reference_matching: { matched_fields: [{ field_id: 'YL-CAND-02' }], excluded_fields: [{ field_id: 'YL-CAND-05' }] },
    },
    legal_authority: {
      status: 'ANSWERED',
      applicable_law_version: { version: '2026-06-29' },
      citations: [
        {
          law_name: '農業天然災害救助辦法',
          article: '第12條',
          version: '2026-06-29',
          official_url: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=M0090019&flno=12',
          exact_source_text: ARTICLE_12,
          source_id: 'M0090019-ARTICLE-12',
        },
      ],
      rule_evaluations: {
        overall_status: 'INSUFFICIENT_FACTS_FOR_ELIGIBILITY_DETERMINATION',
        rule_evaluations: [
          { rule_id: '1_disaster_type', rule_name: 'Disaster Type', state: 'TRUE', citation_id: 'M0090019-ARTICLE-2', reason: '', missing_fields: [] },
          { rule_id: '10_crop_eligibility', rule_name: 'Crop', state: 'UNKNOWN', citation_id: 'M0090019-ARTICLE-6', reason: '', missing_fields: [] },
        ],
        missing_information: ['Relief type'],
      },
    },
    required_follow_up: {
      farmer: ['確認實際耕作作物種類與種植/養殖客觀證明文件'],
      authority: ['核對農業部或地方政府是否已正式公告雲林縣台西鄉為救助地區與品項'],
      field_survey: [],
    },
    limitations: ['DECISION_SUPPORT_ONLY'],
  };
}

/** fetch that answers the relief agent with `reply`; every other request (e.g. the relief catalog) fails. */
function agentFetch(reply: unknown) {
  return vi.fn((url: string) =>
    url.endsWith('/api/agent/chat') ? Promise.resolve(new Response(JSON.stringify(reply), { status: 200 })) : Promise.reject(new TypeError('offline')),
  );
}

/** The body sent to the relief agent. */
const agentBody = (fetchMock: ReturnType<typeof agentFetch>) =>
  JSON.parse((fetchMock.mock.calls.find(([url]) => url.endsWith('/api/agent/chat')) as unknown as [string, RequestInit])[1].body as string);

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
    localStorage.clear();
    flyToTaiwan.mockClear();
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
  });

  it('opens on the home screen with the four main tabs', () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: '主選單' });
    for (const label of ['首頁', '雷達初篩', '田區比對', '補助助手']) {
      expect(within(nav).getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('button', { name: '首頁' })).toHaveAttribute('aria-current', 'page');
  });

  it('home shows the globe and the five steps of the authority flow, in order', async () => {
    render(<App />);
    expect(await screen.findByTestId('globe')).toBeInTheDocument();
    const actions = screen.getByRole('navigation', { name: '開始使用' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent?.replace(/^\d+|→$/g, ''))).toEqual(['颱風前航拍', '雷達初篩', '颱風後航拍', '田區比對', '補助助手']);
  });

  it('home opens with clouds, rain and coastlines on, and the scan ring off', async () => {
    render(<App />);
    await screen.findByTestId('globe');
    const layers = screen.getByRole('group', { name: '地球圖層' });
    for (const on of ['颱風雲圖', '降雨強度', '海岸線']) expect(within(layers).getByRole('checkbox', { name: new RegExp(on) })).toBeChecked();
    expect(within(layers).getByRole('checkbox', { name: '掃描光環' })).not.toBeChecked();
  });

  it('the county picker has the pixel crop playground, hidden from assistive tech, and the flight map does not', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '颱風前航拍' }));
    const pre = screen.getByRole('region', { name: '颱風前航拍' });
    const playground = pre.querySelector('.playground');
    expect(playground).toHaveAttribute('aria-hidden', 'true');
    expect(playground!.querySelectorAll('.prop')).toHaveLength(14);
    pickChampi();
    expect(pre.querySelector('.playground')).toBeNull();
  });

  it('an entry button flies to Taiwan, then opens its screen', async () => {
    render(<App />);
    await screen.findByTestId('globe');
    const actions = screen.getByRole('navigation', { name: '開始使用' });
    await act(async () => {
      fireEvent.click(within(actions).getByRole('button', { name: /田區比對/ }));
    });
    expect(flyToTaiwan).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region', { name: '田區比對' })).toHaveClass('active');
    expect(window.location.hash).toBe('#compare');
  });

  it('hidden screens are inert so keyboard focus cannot reach them', () => {
    render(<App />);
    expect(screen.getByRole('region', { name: '首頁' })).not.toHaveAttribute('inert');
    expect(document.querySelector('section[aria-label="雷達初篩"]')).toHaveAttribute('inert');
    fireEvent.click(screen.getByRole('button', { name: '雷達初篩' }));
    const map = screen.getByRole('region', { name: '雷達初篩' });
    expect(map).not.toHaveAttribute('inert');
    expect(map).toHaveFocus();
  });

  it('pre-typhoon flights ask for region, county, then township; the choice is remembered and radar screening uses it', () => {
    const { unmount } = render(<App />);
    const map = screen.getByRole('region', { name: '雷達初篩' });
    expect(within(map).getByRole('heading', { name: '先在颱風前航拍選擇鄉鎮' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '颱風前航拍' }));
    const pre = screen.getByRole('region', { name: '颱風前航拍' });
    expect(within(pre).getByRole('heading', { name: '要查看哪一個鄉鎮？' })).toBeInTheDocument();
    const region = within(pre).getByRole('combobox', { name: /地區/ });
    const county = within(pre).getByRole('combobox', { name: /縣市/ });
    const town = within(pre).getByRole('combobox', { name: /鄉鎮市區/ });
    expect(county).toBeDisabled();
    // all 22 counties and cities, by region
    const all = ['north', 'central', 'south', 'east', 'islands'].flatMap((r) => {
      fireEvent.change(region, { target: { value: r } });
      return within(county).getAllByRole('option').slice(1).map((o) => o.textContent);
    });
    expect(all).toHaveLength(22);
    expect(all).toContain('金門縣');
    fireEvent.change(region, { target: { value: 'north' } });
    fireEvent.change(county, { target: { value: '臺北市' } });
    // every township is listed; those without data cannot be picked
    expect(within(town).getByRole('option', { name: '大安區（尚無資料）' })).toBeDisabled();
    expect(town).toHaveValue('');
    expect(within(pre).queryByRole('button', { name: /進入颱風前航拍/ })).not.toBeInTheDocument();
    fireEvent.change(region, { target: { value: 'central' } });
    fireEvent.change(county, { target: { value: '雲林縣' } });
    expect(town).toHaveValue('臺西鄉');
    expect(within(town).getAllByRole('option')).toHaveLength(21);
    expect(within(pre).queryByRole('checkbox', { name: /我是農民/ })).not.toBeInTheDocument();
    fireEvent.click(within(pre).getByRole('button', { name: /進入颱風前航拍/ }));
    expect(within(pre).queryByRole('combobox', { name: /地區/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '雷達初篩' }));
    expect(within(map).getByRole('listbox', { name: '候選田區' })).toBeInTheDocument();

    // remembered: a fresh visit opens straight on the chosen county
    unmount();
    render(<App />);
    expect(within(screen.getByRole('region', { name: '颱風前航拍' })).queryByRole('combobox', { name: /地區/ })).not.toBeInTheDocument();
    // 更換鄉鎮 on the radar map reopens the picker on 颱風前航拍
    fireEvent.click(within(screen.getByRole('region', { name: '雷達初篩' })).getByRole('button', { name: '更換鄉鎮' }));
    expect(screen.getByRole('region', { name: '颱風前航拍' })).toHaveClass('active');
    expect(within(screen.getByRole('region', { name: '颱風前航拍' })).getByRole('heading', { name: '要查看哪一個鄉鎮？' })).toBeInTheDocument();
  });

  it('farmer card in the relief assistant: optional, but once ticked the crop is required; the land parcel number is kept', () => {
    render(<App />);
    pickChampi();
    asFarmer();
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    fireEvent.click(within(assist).getByRole('checkbox', { name: /我是農民/ }));
    fireEvent.click(within(assist).getByRole('button', { name: '套用' }));
    expect(within(assist).getByRole('alert')).toHaveTextContent('請選擇作物');
    expect(within(assist).getByRole('combobox', { name: /這塊田種的作物/ })).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(within(assist).getByRole('textbox', { name: /土地地籍/ }), { target: { value: '海口段 0123 地號' } });
    fireEvent.change(within(assist).getByRole('combobox', { name: /這塊田種的作物/ }), { target: { value: 'garlic' } });
    fireEvent.click(within(assist).getByRole('button', { name: '套用' }));
    expect(within(assist).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(assist).getByRole('textbox', { name: /土地地籍/ })).toHaveValue('海口段 0123 地號');
  });

  it('switches the whole interface to English', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    const nav = screen.getByRole('navigation', { name: 'Main menu' });
    expect(within(nav).getByRole('button', { name: 'Radar screening' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    fireEvent.click(within(nav).getByRole('button', { name: 'Relief assistant' }));
    const assist = screen.getByRole('region', { name: 'Relief assistant' });
    expect(within(assist).getByText('Current relief announcements')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '中' }));
    expect(within(screen.getByRole('navigation', { name: '主選單' })).getByRole('button', { name: '雷達初篩' })).toBeInTheDocument();
  });

  it('selecting a parcel on the map list updates the comparison screen', () => {
    render(<App />);
    const map = openChampiMap();
    fireEvent.click(within(map).getByRole('option', { name: /YL-CAND-03/ }));
    fireEvent.click(within(map).getByRole('button', { name: /查看前後比對/ }));
    const compare = screen.getByRole('region', { name: '田區比對' });
    expect(compare).toHaveClass('active');
    expect(within(compare).getByRole('heading', { name: /YL-CAND-03/ })).toBeInTheDocument();
  });

  it('loads the farmland layer only when it is switched on', async () => {
    const square = [[[120.18, 23.72], [120.19, 23.72], [120.19, 23.73], [120.18, 23.72]]];
    const fetchMock = vi.fn((url: string) =>
      url === '/studio/landuse_farmland_taixi.geojson'
        ? Promise.resolve(new Response(JSON.stringify({ features: [{ properties: { class: 'paddy' }, geometry: { type: 'Polygon', coordinates: square } }] })))
        : Promise.reject(new Error('offline')),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    const map = openChampiMap();
    expect(fetchMock).not.toHaveBeenCalledWith('/studio/landuse_farmland_taixi.geojson');
    fireEvent.click(within(map).getByRole('checkbox', { name: /農地類型/ }));
    expect(fetchMock).toHaveBeenCalledWith('/studio/landuse_farmland_taixi.geojson');
    expect(await within(map).findByText(/5 塊候選田都不在圖層內/)).toBeInTheDocument();
    expect(within(map).getByText('水田')).toBeInTheDocument();
    expect(map.querySelectorAll('.landuse path')).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('the damage map sums up our county-wide radar estimate in one sentence and keeps the official figures as a reference', () => {
    render(<App />);
    const map = openChampiMap();
    const summary = within(map).getByRole('region', { name: '這次颱風的受損面積' });
    expect(within(summary).getByText(/全雲林農地/)).toBeInTheDocument();
    const [area, amount] = summary.querySelectorAll('.loss-line');
    expect(area).toHaveTextContent('颱風期間約 2,800 公頃農地雷達明顯變化，其中約 100–600 公頃整片倒伏或淹水。');
    expect(amount).toHaveTextContent('以全台每公頃無收穫損失約 28 萬元換算，損失最多約 1.7 億元；官方雲林農作物損失 1.58 億，相差約 9%。');
    expect(within(summary).getByText(/官方（農業部/)).toHaveTextContent('全台農作物受害 12,938 公頃、損失 7.56 億，換算無收穫 2,652 公頃');
    expect(within(summary).getByRole('link', { name: '原始報告' })).toHaveAttribute('href', expect.stringContaining('moa.gov.tw'));
  });

  it('the map starts on the complete pre-typhoon NISAR pass in false colour', () => {
    render(<App />);
    const map = openChampiMap();
    expect(within(map).getByRole('checkbox', { name: /NISAR 颱風前/ })).toBeChecked();
    const asc = within(map).getByRole('checkbox', { name: 'NISAR 颱風後 10/26' });
    expect(asc).not.toBeChecked();
    fireEvent.click(asc);
    expect(map.querySelector('svg.map image[href*="nisar_post_asc_rgb_map.png"]')).not.toBeNull();
    fireEvent.click(asc);
    const post = within(map).getByRole('checkbox', { name: 'NISAR 颱風後 10/28' });
    expect(post).not.toBeChecked();
    expect([...map.querySelectorAll('svg.map image')].map((i) => i.getAttribute('href'))).toEqual([expect.stringContaining('nisar_pre_rgb_map.png')]);
    fireEvent.click(post);
    expect(map.querySelectorAll('svg.map image')).toHaveLength(2);
  });

  it('draws township boundaries as dashed lines, explained in the layers legend', () => {
    render(<App />);
    const map = openChampiMap();
    const toggle = within(map).getByRole('checkbox', { name: '鄉鎮界線' });
    expect(toggle).toBeChecked();
    expect(toggle.parentElement!.querySelector('.dash-key')).not.toBeNull();
    expect(map.querySelectorAll('svg.map .townships path')).toHaveLength(3);
    fireEvent.click(toggle);
    expect(map.querySelector('svg.map .townships')).toBeNull();
  });

  it('shows the five real candidate fields and filters them by VH trend', () => {
    render(<App />);
    const map = openChampiMap();
    const list = within(map).getByRole('listbox', { name: '候選田區' });
    expect(within(list).getAllByRole('option')).toHaveLength(5);
    fireEvent.click(within(map).getByRole('button', { name: /VH 下降/ }));
    expect(within(list).getAllByRole('option')).toHaveLength(3);
  });

  it('send is disabled until the question has text', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    const send = within(assist).getByRole('button', { name: '送出' });
    expect(send).toBeDisabled();
    fireEvent.change(within(assist).getByRole('textbox', { name: '輸入問題' }), { target: { value: '門檻是多少？' } });
    expect(send).toBeEnabled();
  });

  it('a farmer sees the home page and the relief assistant, which asks for the county first', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('switch', { name: '農政專業模式' }));
    expect(within(screen.getByRole('navigation', { name: '主選單' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['首頁', '補助助手']);
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    fireEvent.change(within(assist).getByRole('combobox', { name: /地區/ }), { target: { value: 'central' } });
    fireEvent.change(within(assist).getByRole('combobox', { name: /縣市/ }), { target: { value: '雲林縣' } });
    fireEvent.click(within(assist).getByRole('button', { name: /進入補助助手/ }));
    expect(within(assist).getByRole('checkbox', { name: /我是農民/ })).toBeInTheDocument();
    fireEvent.click(within(assist).getByRole('button', { name: '更換鄉鎮' }));
    expect(within(assist).getByRole('combobox', { name: /縣市/ })).toHaveValue('雲林縣');
  });

  it('relief assistant: a farmer gets plain words, the law stays verbatim, and the switch shows the authority view', async () => {
    const fetchMock = agentFetch(authorityReply());
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    openChampiMap();
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    const viewSwitch = screen.getByRole('switch', { name: '農政專業模式' });
    // back to the farmer view: only 首頁 and 補助助手 stay in the menu
    fireEvent.click(viewSwitch);
    expect(viewSwitch).toHaveAttribute('aria-checked', 'false');
    expect(within(screen.getByRole('navigation', { name: '主選單' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['首頁', '補助助手']);

    fireEvent.click(within(assist).getByRole('button', { name: '申請需要哪些文件？' }));
    expect(await within(assist).findByText(/回波升高 \+4\.02 dB/)).toBeInTheDocument();
    expect(within(assist).getByText('你登記的作物是大蒜；能不能申請，要看政府有沒有公告這個品項。')).toBeInTheDocument();
    expect(within(assist).getByText('資料不足，還不能判斷是否符合救助資格。')).toBeInTheDocument();
    expect(within(assist).getByText('準備實際種植的作物種類和種植證明文件')).toBeInTheDocument();
    expect(within(assist).getByRole('link', { name: '《農業天然災害救助辦法》第12條' })).toHaveAttribute('href', expect.stringContaining('flno=12'));
    expect(within(assist).getByText(ARTICLE_12)).toBeInTheDocument();
    expect(within(assist).getByText(/公告救助地區的隔天起 10 個工作日內/)).toBeInTheDocument();
    expect(agentBody(fetchMock)).toMatchObject({ mode: 'AUTHORITY', message: '申請需要哪些文件？', field_id: 'YL-CAND-01', crop: '大蒜', lang: 'zh' });

    fireEvent.click(viewSwitch);
    expect(viewSwitch).toHaveAttribute('aria-checked', 'true');
    expect(within(assist).getByText(/【科學觀測】YL-CAND-01 警報前至警報期間，Sentinel-1 VH 中位數變化 \+4\.02 dB/)).toBeInTheDocument();
    expect(within(assist).getByText(/【法規檢核】依《農業天然災害救助辦法》2026-06-29 版/)).toHaveTextContent('資料不足，還不能判斷是否符合救助資格。');
    expect(within(assist).getByText(/符合 1 · 待確認 1/)).toBeInTheDocument();
    expect(within(assist).getByText(ARTICLE_12)).toBeInTheDocument();
    expect(within(assist).queryByText(/公告救助地區的隔天起 10 個工作日內/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('relief assistant says plainly when no article matches, instead of citing nothing', async () => {
    const reply = authorityReply();
    reply.legal_authority.status = 'INSUFFICIENT_LEGAL_BASIS';
    reply.legal_authority.citations = [];
    vi.stubGlobal('fetch', agentFetch(reply));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    fireEvent.click(within(assist).getByRole('button', { name: '申請需要哪些文件？' }));
    expect(await within(assist).findByText('《農業天然災害救助辦法》裡找不到能完整對應這個問題的條文。')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('relief assistant in English: authority view by default, Chinese law text kept as the official wording', async () => {
    const fetchMock = agentFetch(authorityReply());
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Relief assistant' }));
    const assist = screen.getByRole('region', { name: 'Relief assistant' });
    expect(screen.getByRole('switch', { name: 'Authority view' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(assist).getByRole('button', { name: 'What documents do I need?' }));
    expect(await within(assist).findByText(/\[Observation\] YL-CAND-01/)).toBeInTheDocument();
    expect(within(assist).getByText(ARTICLE_12)).toBeInTheDocument();
    expect(within(assist).getByText('Official text in Chinese.')).toBeInTheDocument();
    expect(agentBody(fetchMock)).toMatchObject({ lang: 'en' });
    vi.unstubAllGlobals();
  });

  it('relief assistant says the agent is unavailable instead of inventing an answer', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    fireEvent.change(within(assist).getByRole('textbox', { name: '輸入問題' }), { target: { value: '門檻是多少？' } });
    fireEvent.click(within(assist).getByRole('button', { name: '送出' }));
    expect(await within(assist).findByRole('alert')).toHaveTextContent('AGENT 無法使用');
    vi.unstubAllGlobals();
  });

  it('the helpers greet on the home screen and can be hidden', () => {
    render(<App />);
    expect(screen.getByText('嗨！先選一場災害吧。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '隱藏小幫手' }));
    expect(screen.queryByText('嗨！先選一場災害吧。')).not.toBeInTheDocument();
    expect(localStorage.getItem('sar2action.mascot')).toBe('hidden');
    fireEvent.click(screen.getByRole('button', { name: '顯示小幫手' }));
    expect(screen.getByRole('button', { name: /小幫手：農民和農會人員/ })).toBeInTheDocument();
  });

  it('the helpers apologise when the agent fails', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    fireEvent.click(within(assist).getByRole('button', { name: '申請需要哪些文件？' }));
    expect(await screen.findByText('抱歉，現在連不上。')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('rejects unknown or cross-case parcel IDs instead of falling back to the first parcel', () => {
    const noop = vi.fn();
    const { rerender } = render(
      <CompareScreen selectedId="4183" onSelect={noop} go={noop} eventId="champi-2026-yunlin" onEvent={noop} picking={false} onChangeEvent={noop} farmer={null} onFarmer={noop} savedFarmers={{}} view="authority" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Taixi field not found');

    rerender(
      <AssistScreen selectedId="4183" onSelect={noop} go={noop} eventId={null} onEvent={noop} picking={false} onChangeEvent={noop} farmer={null} onFarmer={noop} savedFarmers={{}} view="authority" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Taixi field not found');
  });

  it('the comparison waits for a county picked on pre-typhoon flights', () => {
    render(<App />);
    const compare = screen.getByRole('region', { name: '田區比對' });
    expect(within(compare).getByRole('heading', { name: '先在颱風前航拍選擇鄉鎮' })).toBeInTheDocument();
    fireEvent.click(within(compare).getByRole('button', { name: /到颱風前航拍/ }));
    expect(screen.getByRole('region', { name: '颱風前航拍' })).toHaveClass('active');
  });

  it('compare screen notes what the VH series shows, each point numbered on the chart', () => {
    render(<App />);
    openChampiMap();
    const compare = screen.getByRole('region', { name: '田區比對' });
    const notes = within(within(compare).getByRole('region', { name: '看出什麼' })).getAllByRole('listitem');
    expect(notes).toHaveLength(3);
    expect(notes[0]).toHaveTextContent('警報期間回波升高 +4.02 dB');
    expect(notes[1]).toHaveTextContent('颱風後回到接近颱風前');
    expect(notes[2]).toHaveTextContent('去年同期變化');
  });

  it('compare screen shows the ascending 10/14 -> 10/26 NISAR pair, which covers all of Taixi', () => {
    render(<App />);
    openChampiMap();
    const compare = screen.getByRole('region', { name: '田區比對' });
    expect(within(compare).getByRole('img', { name: /NISAR HH 雷達影像，2026-10-14（颱風前）/ })).toBeInTheDocument();
    expect(within(compare).getByRole('img', { name: /NISAR HH 雷達影像，2026-10-26（颱風後）/ })).toBeInTheDocument();
    expect(compare.querySelector('image')?.getAttribute('href')).toContain('nisar_pre_asc_hh_map.png');
  });

  it('compare screen shows the team QA, including the failed cross-version NISAR check', () => {
    render(<App />);
    openChampiMap();
    const compare = screen.getByRole('region', { name: '田區比對' });
    fireEvent.click(within(compare).getByRole('button', { name: /5 項檢驗：2 通過、3 未通過/ }));
    const graph = screen.getByRole('dialog', { name: '證據關係圖' });
    expect(within(graph).getByRole('button', { name: /NISAR 前後兩期可直接比較強度/ })).toHaveTextContent('未通過');
  });

  it('compare screen lists the open causes; none is presented as confirmed', () => {
    render(<App />);
    openChampiMap();
    const compare = screen.getByRole('region', { name: '田區比對' });
    const causes = within(compare).getByRole('region', { name: '可能原因' });
    expect(within(causes).getByText('不確定').nextElementSibling).toHaveTextContent('颱風擾動作物或地表、衛星處理版本不同');
    expect(within(causes).getByText('未檢驗').nextElementSibling).toHaveTextContent('收割、整地、土壤濕度變化');
    expect(within(compare).getByText('原因未知')).toBeInTheDocument();
  });

  it('the evidence graph opens only on request and links a cause to its checks', () => {
    render(<App />);
    openChampiMap();
    const compare = screen.getByRole('region', { name: '田區比對' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const opener = within(compare).getByRole('button', { name: /5 項檢驗/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: '證據關係圖' });
    expect(within(dialog).getByRole('button', { name: '關閉' })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: '衛星處理版本不同' }));
    expect(within(dialog).getByRole('button', { name: /NISAR 前後兩期可直接比較強度/ })).not.toHaveClass('dim');
    expect(within(dialog).getByRole('button', { name: /官方損失可對應到個別田區/ })).toHaveClass('dim');
    expect(within(dialog).getByRole('button', { name: 'ASF 處理版本紀錄' })).not.toHaveClass('dim');
    expect(dialog).toHaveTextContent('NISAR 前後兩期版本不同');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('shows no sign-in at all when the server has it off', async () => {
    const fetchMock = vi.fn((url: string) =>
      url === '/api/auth/config' ? Promise.resolve(new Response(JSON.stringify({ enabled: false, google_client_id: null }))) : Promise.reject(new Error('offline')),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/config');
    expect(document.querySelector('.account')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalledWith('/api/me', expect.anything());
    vi.unstubAllGlobals();
  });

  it('a signed-in farmer gets their saved crop back in the relief assistant, and changes are saved', async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const saved = [{ event_id: 'champi-2026-yunlin', field_id: null, crop: 'garlic', crop_other: null, cadastral: '海口段 0123 地號' }];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(init.body as string) : undefined });
        if (url === '/api/auth/config') return Promise.resolve(new Response(JSON.stringify({ enabled: true, google_client_id: 'cid.apps.googleusercontent.com' })));
        if (url === '/api/me') return Promise.resolve(new Response(JSON.stringify({ email: 'farmer@example.com', name: 'A Farmer', role: 'farmer' })));
        if (url === '/api/me/fields') return Promise.resolve(new Response(JSON.stringify(saved)));
        if (url.startsWith('/api/me/fields/')) return Promise.resolve(new Response(JSON.stringify({})));
        return Promise.reject(new Error('offline'));
      }),
    );
    render(<App />);
    await screen.findByText('A Farmer');
    pickChampi();
    asFarmer();
    fireEvent.click(screen.getByRole('button', { name: '補助助手' }));
    const assist = screen.getByRole('region', { name: '補助助手' });
    expect(within(assist).getByRole('checkbox', { name: /我是農民/ })).toBeChecked();
    expect(within(assist).getByRole('combobox', { name: /這塊田種的作物/ })).toHaveValue('garlic');
    expect(within(assist).getByRole('textbox', { name: /土地地籍/ })).toHaveValue('海口段 0123 地號');

    fireEvent.change(within(assist).getByRole('combobox', { name: /這塊田種的作物/ }), { target: { value: 'peanut' } });
    fireEvent.click(within(assist).getByRole('button', { name: '套用' }));
    await act(async () => {});
    expect(calls).toContainEqual({ method: 'PUT', url: '/api/me/fields/champi-2026-yunlin', body: { crop: 'peanut', crop_other: null, cadastral: '海口段 0123 地號' } });
    vi.unstubAllGlobals();
  });

  it('signed out, nothing is saved', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if (url === '/api/auth/config') return Promise.resolve(new Response(JSON.stringify({ enabled: true, google_client_id: 'cid.apps.googleusercontent.com' })));
        if (url === '/api/me') return Promise.resolve(new Response(null, { status: 401 }));
        return Promise.reject(new Error('offline'));
      }),
    );
    render(<App />);
    await act(async () => {});
    openChampiMap();
    await act(async () => {});
    expect(calls.filter((c) => c.includes('/api/me/'))).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('signed in, assistant answers are kept', async () => {
    const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
    const catalog = {
      schedule_version_id: 'V1',
      items: [{ item_id: 'veg_6', display_name: '蔬菜（六）', rate_twd_per_ha: 95000 }],
      announcements: [],
    };
    const est = { calculation_allowed: true, result_status: 'CONDITIONAL_REFERENCE_ESTIMATE', result_label: '', conditional_reference_amount_twd: 1189846 };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(init.body as string) : undefined });
        const ok = (b: unknown) => Promise.resolve(new Response(JSON.stringify(b)));
        if (url === '/api/auth/config') return ok({ enabled: true, google_client_id: 'cid.apps.googleusercontent.com' });
        if (url === '/api/me') return ok({ email: 'farmer@example.com', name: 'A Farmer', role: 'farmer' });
        if (url === '/api/me/fields') return ok([]);
        if (url.startsWith('/api/me/fields/')) return ok({});
        if (url === '/api/me/assistant-log') return Promise.resolve(new Response(null, { status: 204 }));
        if (url === '/api/me/estimates') return ok(est);
        if (url.endsWith('/relief-catalog')) return ok(catalog);
        if (url.endsWith('/relief-estimate')) return ok(est);
        if (url.endsWith('/api/agent/chat')) return ok(authorityReply());
        return Promise.reject(new Error('offline'));
      }),
    );
    render(<App />);
    await screen.findByText('A Farmer');
    pickChampi();
    const assist = farmGarlic();
    fireEvent.click(within(assist).getByRole('button', { name: '申請需要哪些文件？' }));
    await within(assist).findByText(/回波升高 \+4\.02 dB/);
    expect(calls.find((c) => c.url === '/api/me/assistant-log')?.body).toMatchObject({ field_id: 'YL-CAND-01', view: 'farmer', lang: 'zh', question: '申請需要哪些文件？' });
    expect(within(assist).queryByRole('button', { name: '存下這次試算' })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('a signed-in authority sees their name and role, and can sign out', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if (url === '/api/auth/config') return Promise.resolve(new Response(JSON.stringify({ enabled: true, google_client_id: 'cid.apps.googleusercontent.com' })));
        if (url === '/api/me') return Promise.resolve(new Response(JSON.stringify({ email: 'officer@example.com', name: 'Officer Lin', role: 'authority' })));
        if (url === '/api/auth/logout') return Promise.resolve(new Response(null, { status: 204 }));
        return Promise.reject(new Error('offline'));
      }),
    );
    render(<App />);
    const who = await screen.findByText('Officer Lin');
    expect(within(who.closest('summary')!).getByText('農政')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '登出' }));
    await act(async () => {});
    expect(calls).toContain('POST /api/auth/logout');
    expect(screen.queryByText('Officer Lin')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
