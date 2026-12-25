import type { ApiErrorBody, Issue } from '@iot/core';

/** API 呼叫失敗。message 是伺服器給的白話說明，可直接顯示。 */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: Issue[] = [],
  ) {
    super(message);
  }
}

export async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiFailure(0, 'network', '連不上伺服器，請確認網路或伺服器是否開著。');
  }
  if (res.status === 204) return undefined as T;
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiFailure(res.status, err.error ?? 'unknown', err.message ?? `伺服器回應 ${res.status}`, err.issues ?? []);
  }
  return data as T;
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
