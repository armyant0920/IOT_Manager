// 連線權杖：給 AI 助理（Claude 桌面版的擴充套件）使用的登入方式，以及它不能做的事。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type Method, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

async function withToken(token: string, method: Method, url: string, body?: unknown) {
  const res = await t.app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { payload: body as object }) });
  return { status: res.statusCode, body: res.body ? res.json() : undefined };
}

const newToken = async (name = 'Claude 桌面版') => (await t.api('POST', '/api/tokens', { name })).body as { token: string; view: { id: number; name: string } };

describe('管理', () => {
  it('產生後只顯示一次；列表不含權杖本身；可作廢', async () => {
    const created = await newToken();
    expect(created.token).toMatch(/^iotm_[A-Za-z0-9_-]{40,}$/);
    expect(created.view).toMatchObject({ name: 'Claude 桌面版', lastUsedAt: null });

    const list = await t.api('GET', '/api/tokens');
    expect(list.body.tokens).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(created.token);

    expect((await withToken(created.token, 'GET', '/api/devices')).status).toBe(200);
    expect((await t.api('GET', '/api/tokens')).body.tokens[0].lastUsedAt).toBeGreaterThan(0);

    expect((await t.api('DELETE', `/api/tokens/${created.view.id}`)).status).toBe(204);
    const after = await withToken(created.token, 'GET', '/api/devices');
    expect(after.status).toBe(401);
    expect(after.body.message).toContain('重新產生');
    expect((await t.api('DELETE', `/api/tokens/${created.view.id}`)).status).toBe(404);
  });

  it('名稱必填；未登入不能產生', async () => {
    expect((await t.api('POST', '/api/tokens', { name: '' })).status).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/api/tokens', payload: { name: 'x' } })).statusCode).toBe(401);
  });

  it('亂猜的權杖、登入用的 cookie 值都不能當權杖用', async () => {
    expect((await withToken('iotm_' + 'a'.repeat(43), 'GET', '/api/devices')).status).toBe(401);
    expect((await withToken('not-a-token', 'GET', '/api/devices')).status).toBe(401);
    expect((await withToken(t.cookie.split('=')[1]!, 'GET', '/api/devices')).status).toBe(401);
    // 帶了無效的權杖時，即使同時帶著有效的 cookie 也不放行（避免混淆是誰在操作）。
    const both = await t.app.inject({ url: '/api/devices', headers: { cookie: t.cookie, authorization: 'Bearer nope' } });
    expect(both.statusCode).toBe(401);
  });
});

describe('擴充套件下載', () => {
  it('有設定檔案時可下載（需登入）；沒有時回報不可用', async () => {
    expect((await t.api('GET', '/api/extension/info')).body).toEqual({ available: false });
    expect((await t.api('GET', '/api/extension')).status).toBe(404);
    await t.close();

    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'iot-ext-'));
    const file = join(dir, 'iot-manager.mcpb');
    writeFileSync(file, 'PK-fake-extension');
    try {
      t = await createTestApp({ extensionFile: file });
      expect((await t.api('GET', '/api/extension/info')).body).toEqual({ available: true });
      const res = await t.app.inject({ url: '/api/extension', headers: { cookie: t.cookie } });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="iot-manager.mcpb"');
      expect(res.body).toBe('PK-fake-extension');
      expect((await t.app.inject({ url: '/api/extension' })).statusCode).toBe(401);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('AI 助理可以做的事', () => {
  it('建立虛擬板、接元件、下指令、模擬、建立並執行規則', async () => {
    const { token } = await newToken();
    const api = (method: Method, url: string, body?: unknown) => withToken(token, method, url, body);

    expect((await api('GET', '/api/catalog')).status).toBe(200);
    expect((await api('POST', '/api/devices', { name: '陽台', boardId: 'esp32-devkitc-38', id: 'd1' })).status).toBe(201);
    const config = await api('PUT', '/api/devices/d1/config', {
      components: [{ id: 'pump', type: 'relay', pins: { signal: 26 } }, { id: 'soil', type: 'analog', pins: { signal: 34 } }],
      labels: { pump: '水泵' },
    });
    expect(config.status).toBe(200);
    expect((await api('POST', '/api/devices/d1/components/pump/commands', { name: 'set', args: { on: true } })).status).toBe(202);
    expect((await api('POST', '/api/devices/d1/components/soil/simulate', { values: { ratio: 0.2 } })).status).toBe(200);
    const rule = await api('POST', '/api/rules', { name: '提醒', trigger: { type: 'time', at: '07:00', days: [1] }, actions: [{ type: 'notify', message: '早安' }] });
    expect(rule.status).toBe(201);
    expect((await api('POST', `/api/rules/${rule.body.rule.id}/run`)).body.run.status).toBe('ok');
    expect((await api('GET', '/api/notifications')).body.notifications).toHaveLength(1);
    expect((await api('DELETE', `/api/rules/${rule.body.rule.id}`)).status).toBe(204);
    expect((await api('GET', '/api/devices/d1/components/soil/history?field=ratio')).status).toBe(200);
  });
});

describe('只能由本人在網站上做的事', () => {
  it('刪除裝置、虛擬／實體互轉、無線更新、管理權杖、推播訂閱：用權杖一律拒絕並說明', async () => {
    const { token, view } = await newToken();
    await t.api('POST', '/api/devices', { name: '陽台', boardId: 'esp32-devkitc-38', id: 'd1' });
    const forbidden: [Method, string, unknown?][] = [
      ['DELETE', '/api/devices/d1'],
      ['POST', '/api/devices/d1/runtime', { runtime: 'real', host: '192.168.1.10' }],
      ['POST', '/api/devices/d1/ota'],
      ['GET', '/api/tokens'],
      ['POST', '/api/tokens', { name: '再一個' }],
      ['DELETE', `/api/tokens/${view.id}`],
      ['POST', '/api/push/subscriptions', { subscription: { endpoint: 'https://x/', keys: { p256dh: 'p', auth: 'a' } } }],
      ['DELETE', '/api/push/subscriptions', { endpoint: 'https://x/' }],
    ];
    for (const [method, url, body] of forbidden) {
      const res = await withToken(token, method, url, body);
      expect(res.status, `${method} ${url}`).toBe(403);
      expect(res.body.error).toBe('needs_owner');
      expect(res.body.message).toContain('只能由你本人');
    }
    // 什麼都沒被改動。
    const device = (await t.api('GET', '/api/devices/d1')).body.device;
    expect(device).toMatchObject({ runtime: 'virtual', hasToken: false });
    expect((await t.api('GET', '/api/tokens')).body.tokens).toHaveLength(1);
    // 同樣的操作，本人登入就可以。
    expect((await t.api('DELETE', '/api/devices/d1')).status).toBe(204);
  });

  it('網址後面加查詢字串或換大小寫也繞不過去', async () => {
    const { token } = await newToken();
    await t.api('POST', '/api/devices', { name: '陽台', boardId: 'esp32-devkitc-38', id: 'd1' });
    expect((await withToken(token, 'DELETE', '/api/devices/d1?x=1')).status).toBe(403);
    expect((await withToken(token, 'POST', '/api/devices/d1/runtime?x=1', { runtime: 'real' })).status).toBe(403);
    // 路徑大小寫不同就不是同一個路由（404），不會意外執行。
    expect((await withToken(token, 'DELETE', '/API/devices/d1')).status).not.toBe(204);
    expect((await t.api('GET', '/api/devices/d1')).status).toBe(200);
  });
});
