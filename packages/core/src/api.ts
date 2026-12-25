// 伺服器 API 與即時推播的資料形狀，網頁與伺服器共用。
import type { BoardDef, ComponentDef, PinFlagDef } from './catalog.js';
import type { DeviceConfig, HelloMessage, Issue } from './validate.js';
import type { RuleDefinition } from './rules.js';

export type Runtime = 'virtual' | 'real';

export interface DeviceView {
  id: string;
  name: string;
  boardId: string;
  runtime: Runtime;
  /** 實體板是否已核發連線權杖。權杖本身只在核發當下回傳一次。 */
  hasToken: boolean;
  /** 實體板開通時設定的伺服器位址；虛擬板為 null。 */
  serverHost: string | null;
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

export interface FirmwareInfo {
  /** 伺服器上有沒有可供燒錄與更新的韌體檔。 */
  available: boolean;
  version: string | null;
  /** 有韌體檔的晶片家族，例如 esp32、esp32s3。 */
  chips: string[];
}

export interface ServerInfo {
  /** 板子連入用的 MQTT 埠。 */
  mqttPort: number | null;
  /** 管理者指定的對外位址（PUBLIC_HOST）；沒有則為 null。 */
  publicHost: string | null;
  /** 這台伺服器的區網位址（在 Docker 內執行時是容器的位址，不能直接用）。 */
  addresses: string[];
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
  | { type: 'component.event'; deviceId: string; componentId: string; name: string; payload: unknown; at: number }
  | { type: 'rule.changed'; ruleId: string; at: number }
  | { type: 'rule.run'; ruleId: string; run: RunView; at: number }
  | { type: 'notification'; notification: NotificationView; at: number };

// ---------- 規則、通知、歷史 ----------

export interface RunView {
  id: number;
  /** 為什麼執行：定時、狀態變化、事件，或使用者手動。 */
  reason: 'time' | 'state' | 'event' | 'manual';
  status: 'ok' | 'failed' | 'skipped';
  /** 失敗或略過的原因（白話）。 */
  detail: string;
  startedAt: number;
  finishedAt: number;
}

export interface RuleView extends RuleDefinition {
  id: string;
  createdAt: number;
  updatedAt: number;
  lastRun: RunView | null;
}

export interface NotificationView {
  id: number;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
}

export interface HistoryPoint {
  /** 這個時間區段的起點（毫秒）。 */
  at: number;
  /** 區段內的平均值；開關類的欄位為 0 到 1。 */
  value: number;
  min: number;
  max: number;
}
