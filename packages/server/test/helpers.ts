import type { FastifyInstance } from 'fastify';
import mqtt, { type MqttClient } from 'mqtt';
import { buildApp, type AppConfig } from '../src/app.js';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface TestApp {
  app: FastifyInstance;
  cookie: string;
  /** 以已登入的身分呼叫 API。 */
  api(method: Method, url: string, body?: unknown): Promise<{ status: number; body: any }>;
  close(): Promise<void>;
}

export const ADMIN = { username: 'admin', password: 'correct-horse-battery' };

export async function createTestApp(config: AppConfig = {}): Promise<TestApp> {
  const app = await buildApp(config);
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
  if (setup.statusCode !== 201) throw new Error(`setup 失敗：${setup.body}`);
  const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
  return {
    app,
    cookie,
    async api(method, url, body) {
      const res = await app.inject({
        method,
        url,
        headers: { cookie },
        ...(body === undefined ? {} : { payload: body as object }),
      });
      return { status: res.statusCode, body: res.body ? res.json() : undefined };
    },
    close: () => app.close(),
  };
}

/** 扮演一塊實體板：用裝置代號與權杖連上 broker。 */
export function connectDevice(
  port: number,
  deviceId: string,
  token: string,
  extra: Partial<mqtt.IClientOptions> = {},
): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(`mqtt://127.0.0.1:${port}`, {
      clientId: deviceId,
      username: deviceId,
      password: token,
      reconnectPeriod: 0,
      connectTimeout: 3000,
      ...extra,
    });
    client.once('connect', () => resolve(client));
    client.once('error', (err) => {
      client.end(true);
      reject(err);
    });
  });
}

/** 等到條件成立；逾時則丟出錯誤。用來等待非同步的 MQTT／WebSocket 效果。 */
export async function waitFor<T>(fn: () => T | undefined | null | false | Promise<T | undefined | null | false>, what: string, timeoutMs = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v !== undefined && v !== null && v !== false) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`等不到：${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
