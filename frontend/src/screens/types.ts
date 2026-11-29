import type { FarmerInfo } from '../data/farmer';
import type { AnswerView } from './AuthorityAnswer';

export type ScreenKey = 'home' | 'preflight' | 'map' | 'postflight' | 'compare' | 'assist';

export interface ScreenProps {
  selectedId: string;
  onSelect: (id: string) => void;
  go: (screen: ScreenKey) => void;
  /** County/disaster event chosen on 颱風前航拍 (remembered); null until the user picks one. */
  eventId: string | null;
  onEvent: (id: string) => void;
  /** The township picker is open on 颱風前航拍 (first visit, or 更換鄉鎮 from any screen). */
  picking: boolean;
  /** Open the county picker: switches to 颱風前航拍. */
  onChangeEvent: () => void;
  /** Farmer's own field info from the event picker; null when not given. */
  farmer: FarmerInfo | null;
  /** The farmer card given when picking `eventId`. */
  onFarmer: (info: FarmerInfo | null, eventId: string) => void;
  /** Farmer cards a signed-in user saved, by event; empty when signed out. */
  savedFarmers: Record<string, FarmerInfo>;
  /** 農民 or 農政, switched in the top bar: how the assistant words its answers. */
  view: AnswerView;
}
