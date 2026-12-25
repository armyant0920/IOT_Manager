import { join } from 'node:path';

export interface ServerConfig {
  host: string;
  port: number;
  /** 前端建置產物的目錄；未設定時只提供 API。 */
  webDist: string | undefined;
  /** SQLite 檔案路徑；':memory:' 表示不落地（測試用）。 */
  dbPath: string;
  /** 板子連入的 MQTT 埠；null 表示不對外開放（測試用）。0 表示由系統挑一個空的埠。 */
  mqttPort: number | null;
  /** 韌體檔的目錄（scripts/package-firmware.mjs 的輸出）；未設定時網頁燒錄與無線更新不可用。 */
  firmwareDir: string | undefined;
  /** 板子與其他裝置用來連到這台伺服器的位址（區網 IP 或主機名稱）；在 Docker 內無法自動得知，需由此指定。 */
  publicHost: string | undefined;
  /** Claude 桌面版擴充套件（.mcpb）的檔案路徑；未設定時網站不提供下載。 */
  extensionFile: string | undefined;
  /** 定時規則依據的時區（IANA 名稱，例如 Asia/Taipei）。 */
  timeZone: string;
}

function parsePort(name: string, raw: string | undefined, fallback: number): number {
  const port = Number(raw ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} 不合法：${raw}`);
  }
  return port;
}

function parseTimeZone(raw: string | undefined): string {
  const zone = raw || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    throw new Error(`TZ 不是有效的時區：${raw}（請用 Asia/Taipei 這種寫法）`);
  }
  return zone;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST ?? '0.0.0.0',
    port: parsePort('PORT', env.PORT, 3000),
    webDist: env.WEB_DIST || undefined,
    dbPath: env.DB_PATH || join(env.DATA_DIR || './data', 'iot-manager.db'),
    mqttPort: parsePort('MQTT_PORT', env.MQTT_PORT, 1883),
    firmwareDir: env.FIRMWARE_DIR || undefined,
    publicHost: env.PUBLIC_HOST || undefined,
    extensionFile: env.EXTENSION_FILE || undefined,
    timeZone: parseTimeZone(env.TZ),
  };
}
