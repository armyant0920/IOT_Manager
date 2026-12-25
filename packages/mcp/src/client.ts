// 對 IOT Manager 伺服器的 HTTP 呼叫。所有檢查與權限都在伺服器；這裡只負責傳遞與把錯誤講清楚。
import type { ApiErrorBody } from '@iot/core';

export interface ApiClient {
  readonly baseUrl: string;
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
}

/** 給 AI 助理看的錯誤：說明發生什麼事，以及該請使用者做什麼。 */
export class BridgeError extends Error {}

export function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  if (value === '') return 'http://localhost:3000';
  return /^https?:\/\//.test(value) ? value : `http://${value}`;
}

export function createClient(baseUrl: string, token: string | undefined, fetchImpl: typeof fetch = fetch): ApiClient {
  return {
    baseUrl,
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      if (!token) {
        throw new BridgeError(
          '還沒有設定連線權杖。請使用者打開 IOT Manager 網站 →「設定」→「產生連線權杖」，' +
            '再到 Claude 桌面版的 設定 → 擴充功能 → IOT Manager，把權杖貼到「連線權杖」欄位。',
        );
      }
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch {
        throw new BridgeError(
          `連不上 IOT Manager（${baseUrl}）。請使用者確認：(1) 伺服器有在執行（在專案資料夾執行 docker compose up -d）；` +
            '(2) 擴充套件設定裡的「網站位址」正確。',
        );
      }
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      let data: unknown;
      try {
        data = text === '' ? undefined : JSON.parse(text);
      } catch {
        data = undefined;
      }
      if (!res.ok) {
        const err = (data ?? {}) as Partial<ApiErrorBody>;
        const issues = (err.issues ?? []).map((i) => `- ${i.message}`).join('\n');
        throw new BridgeError(`${err.message ?? `伺服器回應 ${res.status}`}${issues ? `\n${issues}` : ''}`);
      }
      return data as T;
    },
  };
}
