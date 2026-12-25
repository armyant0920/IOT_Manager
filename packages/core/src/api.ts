// 伺服器 API 與即時推播的資料形狀，網頁與伺服器共用。
import type { BoardDef, ComponentDef, PinFlagDef } from './catalog.js';
import type { DeviceConfig, HelloMessage, Issue } from './validate.js';

export type Runtime = 'virtual' | 'real';

export interface DeviceView {
  id: string;
  name: string;
  boardId: string;
  runtime: Runtime;
  /** 實體板是否已核發連線權杖。權杖本身只在核發當下回傳一次。 */
  hasToken: boolean;
  online: boolean;
  lastSeenAt: number | null;
  config: DeviceConfig;
  /** 元件代號 → 使用者取的顯示名稱。只存在平台上，不會下發給板子。 */
  labels: Record<string, string>;
  hello: HelloMessage | null;
  states: Record<string, { state: unknown; updatedAt: number }>;
  createdAt: number;
  updatedAt: number;
}

export interface EventView {
  id: number;
  componentId: string;
  name: string;
  payload: unknown;
  createdAt: number;
}

export interface CatalogResponse {
  contractVersion: number;
  boards: BoardDef[];
  components: ComponentDef[];
  pinFlags: Record<string, PinFlagDef>;
}

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
  username: string | null;
}

/** API 失敗時的回應內容。message 是可以直接給使用者看的白話說明。 */
export interface ApiErrorBody {
  error: string;
  message: string;
  issues?: Issue[];
}

/** 推播給瀏覽器的即時訊息。 */
export type LiveMessage =
  | { type: 'device.online'; deviceId: string; online: boolean; at: number }
  | { type: 'device.hello'; deviceId: string; hello: HelloMessage; at: number }
  | { type: 'device.updated'; deviceId: string; at: number }
  | { type: 'device.deleted'; deviceId: string; at: number }
  | { type: 'component.state'; deviceId: string; componentId: string; state: unknown; at: number }
  | { type: 'component.event'; deviceId: string; componentId: string; name: string; payload: unknown; at: number };
