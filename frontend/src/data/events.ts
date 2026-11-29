/**
 * Taiwan's counties and the disaster events the app can open in them.
 *
 * Curated by hand for now. Later this list can be fed from 中央氣象署 typhoon warnings
 * plus 農業部 relief announcements (which counties qualify for cash relief).
 */
import type { Lang, Text } from '../i18n';

export type RegionKey = 'north' | 'central' | 'south' | 'east' | 'islands';

export const REGIONS: { key: RegionKey; label: Text }[] = [
  { key: 'north', label: { zh: '北部', en: 'Northern' } },
  { key: 'central', label: { zh: '中部', en: 'Central' } },
  { key: 'south', label: { zh: '南部', en: 'Southern' } },
  { key: 'east', label: { zh: '東部', en: 'Eastern' } },
  { key: 'islands', label: { zh: '離島', en: 'Outlying islands' } },
];

/** Taiwan's 22 special municipalities, counties and cities (內政部), by region. */
export const COUNTIES: { region: RegionKey; name: Text }[] = [
  { region: 'north', name: { zh: '基隆市', en: 'Keelung City' } },
  { region: 'north', name: { zh: '臺北市', en: 'Taipei City' } },
  { region: 'north', name: { zh: '新北市', en: 'New Taipei City' } },
  { region: 'north', name: { zh: '桃園市', en: 'Taoyuan City' } },
  { region: 'north', name: { zh: '新竹市', en: 'Hsinchu City' } },
  { region: 'north', name: { zh: '新竹縣', en: 'Hsinchu County' } },
  { region: 'north', name: { zh: '宜蘭縣', en: 'Yilan County' } },
  { region: 'central', name: { zh: '苗栗縣', en: 'Miaoli County' } },
  { region: 'central', name: { zh: '臺中市', en: 'Taichung City' } },
  { region: 'central', name: { zh: '彰化縣', en: 'Changhua County' } },
  { region: 'central', name: { zh: '南投縣', en: 'Nantou County' } },
  { region: 'central', name: { zh: '雲林縣', en: 'Yunlin County' } },
  { region: 'south', name: { zh: '嘉義市', en: 'Chiayi City' } },
  { region: 'south', name: { zh: '嘉義縣', en: 'Chiayi County' } },
  { region: 'south', name: { zh: '臺南市', en: 'Tainan City' } },
  { region: 'south', name: { zh: '高雄市', en: 'Kaohsiung City' } },
  { region: 'south', name: { zh: '屏東縣', en: 'Pingtung County' } },
  { region: 'east', name: { zh: '花蓮縣', en: 'Hualien County' } },
  { region: 'east', name: { zh: '臺東縣', en: 'Taitung County' } },
  { region: 'islands', name: { zh: '澎湖縣', en: 'Penghu County' } },
  { region: 'islands', name: { zh: '金門縣', en: 'Kinmen County' } },
  { region: 'islands', name: { zh: '連江縣', en: 'Lienchiang County' } },
];

export interface DisasterEvent {
  id: string;
  region: RegionKey;
  /** Chinese and international names, e.g. 薔琵颱風 / Typhoon CHAMPI. */
  name: Text;
  intlName: string;
  kind: Text;
  county: Text;
  town: Text;
  /** Period the storm circle was over Taiwan's land (CWA). */
  period: string;
  /** Whether NISAR scenes for this event are already processed. */
  hasImagery: boolean;
}

export const EVENTS: DisasterEvent[] = [
  {
    id: 'champi-2026-yunlin',
    region: 'central',
    name: { zh: '薔琵颱風', en: 'Typhoon Champi' },
    intlName: 'CHAMPI',
    kind: { zh: '颱風', en: 'Typhoon' },
    county: { zh: '雲林縣', en: 'Yunlin County' },
    town: { zh: '臺西鄉', en: 'Taixi Township' },
    period: '2026-10-23 – 10-24',
    hasImagery: true,
  },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** e.g. 雲林縣 薔琵颱風（CHAMPI，2026 年 10 月）; short, without the county, where the county is already chosen. */
export function eventLabel(e: DisasterEvent, lang: Lang, withCounty = true) {
  const year = e.period.slice(0, 4);
  const month = Number(e.period.slice(5, 7));
  if (!withCounty) return lang === 'zh' ? `${e.name.zh}（${year}/${month}）` : `${e.name.en} (${MONTHS[month - 1]} ${year})`;
  return lang === 'zh' ? `${e.county.zh} ${e.name.zh}（${e.intlName}，${year} 年 ${month} 月）` : `${e.name.en}, ${e.county.en} (${MONTHS[month - 1]} ${year})`;
}
