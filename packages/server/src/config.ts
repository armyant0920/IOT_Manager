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
}

function parsePort(name: string, raw: string | undefined, fallback: number): number {
  const port = Number(raw ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} 不合法：${raw}`);
  }
  return port;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST ?? '0.0.0.0',
    port: parsePort('PORT', env.PORT, 3000),
    webDist: env.WEB_DIST || undefined,
    dbPath: env.DB_PATH || join(env.DATA_DIR || './data', 'iot-manager.db'),
    mqttPort: parsePort('MQTT_PORT', env.MQTT_PORT, 1883),
  };
}
