import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const BOARD = 'esp32-devkitc-38';

describe('目錄', () => {
  it('回傳板子、元件與腳位旗標', async () => {
    const { status, body } = await t.api('GET', '/api/catalog');
    expect(status).toBe(200);
    expect(body.boards).toHaveLength(5);
    expect(body.components.map((c: { type: string }) => c.type)).toContain('relay');
    expect(body.pinFlags.strapping.explain).toBeTruthy();
  });
});

describe('裝置管理', () => {
  it('新增的裝置是虛擬板、立即在線、設定為空', async () => {
    const { status, body } = await t.api('POST', '/api/devices', { name: '客廳', boardId: BOARD });
    expect(status).toBe(201);
    expect(body.device).toMatchObject({
      name: '客廳',
      boardId: BOARD,
      runtime: 'virtual',
      hasToken: false,
      online: true,
      config: { version: 1, components: [] },
      states: {},
    });
    expect(body.device.id).toMatch(/^dev-[0-9a-f]{10}$/);

    const list = await t.api('GET', '/api/devices');
    expect(list.body.devices).toHaveLength(1);
    const one = await t.api('GET', `/api/devices/${body.device.id}`);
    expect(one.body.device.id).toBe(body.device.id);
  });

  it('可自訂代號；重複、不合法、板子不存在都會被拒絕', async () => {
    expect((await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'living-room' })).status).toBe(201);
    expect((await t.api('POST', '/api/devices', { name: 'b', boardId: BOARD, id: 'living-room' })).status).toBe(409);
    expect((await t.api('POST', '/api/devices', { name: 'c', boardId: BOARD, id: 'a/b' })).status).toBe(422);
    expect((await t.api('POST', '/api/devices', { name: 'd', boardId: 'nope' })).status).toBe(422);
    expect((await t.api('POST', '/api/devices', { name: '', boardId: BOARD })).status).toBe(400);
    expect((await t.api('POST', '/api/devices', { boardId: BOARD })).status).toBe(400);
  });

  it('改名、刪除、查無此裝置', async () => {
    await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'd1' });
    const patched = await t.api('PATCH', '/api/devices/d1', { name: '新名字' });
    expect(patched.body.device.name).toBe('新名字');
    expect((await t.api('DELETE', '/api/devices/d1')).status).toBe(204);
    expect((await t.api('GET', '/api/devices/d1')).status).toBe(404);
    expect((await t.api('DELETE', '/api/devices/d1')).status).toBe(404);
    expect((await t.api('PATCH', '/api/devices/d1', { name: 'x' })).status).toBe(404);
  });
});

describe('設定', () => {
  beforeEach(async () => {
    await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'd1' });
  });

  it('儲存合法設定：補預設值、版本遞增', async () => {
    const { status, body } = await t.api('PUT', '/api/devices/d1/config', {
      components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }],
    });
    expect(status).toBe(200);
    expect(body.issues).toEqual([]);
    expect(body.device.config).toEqual({
      version: 2,
      components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } }],
    });
    const again = await t.api('PUT', '/api/devices/d1/config', { components: [] });
    expect(again.body.device.config.version).toBe(3);
  });

  it('有錯誤的設定不儲存，並回傳白話的問題清單', async () => {
    const { status, body } = await t.api('PUT', '/api/devices/d1/config', {
      components: [{ id: 'lamp', type: 'relay', pins: { signal: 34 } }],
    });
    expect(status).toBe(422);
    expect(body.error).toBe('invalid_config');
    expect(body.issues[0]).toMatchObject({ severity: 'error', code: 'pin_capability', componentId: 'lamp', gpio: 34 });
    expect((await t.api('GET', '/api/devices/d1')).body.device.config).toEqual({ version: 1, components: [] });
  });

  it('只有警告的設定可以儲存，警告一併回傳', async () => {
    const { status, body } = await t.api('PUT', '/api/devices/d1/config', {
      components: [{ id: 'lamp', type: 'relay', pins: { signal: 12 } }],
    });
    expect(status).toBe(200);
    expect(body.issues).toHaveLength(1);
    expect(body.issues[0].severity).toBe('warning');
  });

  it('元件的顯示名稱：可設定、省略時沿用、元件移除時一併清掉', async () => {
    const two = [
      { id: 'lamp', type: 'relay', pins: { signal: 26 } },
      { id: 'fan', type: 'relay', pins: { signal: 27 } },
    ];
    let r = await t.api('PUT', '/api/devices/d1/config', { components: two, labels: { lamp: ' 客廳的燈 ', fan: '電風扇', ghost: '不存在', empty: '' } });
    expect(r.body.device.labels).toEqual({ lamp: '客廳的燈', fan: '電風扇' });
    // 沒帶 labels → 沿用。
    r = await t.api('PUT', '/api/devices/d1/config', { components: two });
    expect(r.body.device.labels).toEqual({ lamp: '客廳的燈', fan: '電風扇' });
    // 移除 fan → 名稱跟著消失。
    r = await t.api('PUT', '/api/devices/d1/config', { components: two.slice(0, 1) });
    expect(r.body.device.labels).toEqual({ lamp: '客廳的燈' });
    // 帶空字串 → 清除名稱。
    r = await t.api('PUT', '/api/devices/d1/config', { components: two.slice(0, 1), labels: { lamp: '' } });
    expect(r.body.device.labels).toEqual({});
    // 太長 → 拒絕，且不儲存。
    r = await t.api('PUT', '/api/devices/d1/config', { components: [], labels: { lamp: 'x'.repeat(41) } });
    expect(r.status).toBe(422);
    expect((await t.api('GET', '/api/devices/d1')).body.device.config.components).toHaveLength(1);
  });

  it('換板子型號時重新檢查接線', async () => {
    await t.api('PUT', '/api/devices/d1/config', { components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }] });
    // S3 沒有 GPIO 26。
    const bad = await t.api('PATCH', '/api/devices/d1', { boardId: 'esp32-s3-devkitc-1' });
    expect(bad.status).toBe(422);
    expect(bad.body.issues[0].code).toBe('unknown_pin');
    expect((await t.api('GET', '/api/devices/d1')).body.device.boardId).toBe(BOARD);
    // 30 腳的 ESP32 有 GPIO 26。
    const ok = await t.api('PATCH', '/api/devices/d1', { boardId: 'esp32-devkit-v1-30' });
    expect(ok.status).toBe(200);
    expect(ok.body.device.boardId).toBe('esp32-devkit-v1-30');
  });
});

describe('Wokwi 模擬檔', () => {
  it('下載目前接線的 diagram.json', async () => {
    await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'd1' });
    await t.api('PUT', '/api/devices/d1/config', { components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }] });
    const res = await t.app.inject({ method: 'GET', url: '/api/devices/d1/wokwi', headers: { cookie: t.cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="diagram.json"');
    const diagram = res.json();
    expect(diagram.parts.map((p: { id: string }) => p.id)).toEqual(['esp', 'lamp']);
    expect(diagram.connections).toContainEqual(['lamp:IN', 'esp:26', 'green', []]);
  });

  it('不支援的板子回傳白話原因；不存在的裝置 404；未登入 401', async () => {
    await t.api('POST', '/api/devices', { name: 'mini', boardId: 'esp32-c3-supermini', id: 'd2' });
    const r = await t.api('GET', '/api/devices/d2/wokwi');
    expect(r.status).toBe(422);
    expect(r.body.message).toContain('還不支援匯出');
    expect((await t.api('GET', '/api/devices/nope/wokwi')).status).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/api/devices/d2/wokwi' })).statusCode).toBe(401);
  });
});

describe('虛擬／實體切換', () => {
  beforeEach(async () => {
    await t.api('POST', '/api/devices', { name: 'a', boardId: BOARD, id: 'd1' });
    await t.api('PUT', '/api/devices/d1/config', { components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }] });
  });

  it('轉為實體時核發權杖（只回傳一次），設定原封不動', async () => {
    const before = (await t.api('GET', '/api/devices/d1')).body.device;
    const { status, body } = await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' });
    expect(status).toBe(200);
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(body.device).toMatchObject({ runtime: 'real', hasToken: true, config: before.config });
    const fetched = await t.api('GET', '/api/devices/d1');
    expect(JSON.stringify(fetched.body)).not.toContain(body.token);
  });

  it('再次轉為實體會換發新權杖', async () => {
    const a = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' })).body.token;
    const b = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' })).body.token;
    expect(a).not.toBe(b);
    expect(t.app.devices.authenticate('d1', a)).toBe(false);
    expect(t.app.devices.authenticate('d1', b)).toBe(true);
  });

  it('轉回虛擬時作廢權杖，設定原封不動', async () => {
    const token = (await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' })).body.token;
    const { body } = await t.api('POST', '/api/devices/d1/runtime', { runtime: 'virtual' });
    expect(body.token).toBeUndefined();
    expect(body.device).toMatchObject({ runtime: 'virtual', hasToken: false });
    expect(body.device.config.components).toHaveLength(1);
    expect(t.app.devices.authenticate('d1', token)).toBe(false);
  });

  it('不接受其他 runtime 值', async () => {
    expect((await t.api('POST', '/api/devices/d1/runtime', { runtime: 'cloud' })).status).toBe(400);
  });
});

describe('指令', () => {
  beforeEach(async () => {
    await t.api('POST', '/api/devices', { name: '客廳', boardId: BOARD, id: 'd1' });
    await t.api('PUT', '/api/devices/d1/config', { components: [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }] });
  });

  it('先檢查指令本身，再檢查是否在線', async () => {
    // 轉為實體但沒有板子連上來 → 離線。
    await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' });
    const url = '/api/devices/d1/components/lamp/commands';
    expect((await t.api('POST', url, { name: 'explode' })).status).toBe(422);
    expect((await t.api('POST', url, { name: 'set', args: { on: 'yes' } })).status).toBe(422);
    expect((await t.api('POST', '/api/devices/d1/components/nope/commands', { name: 'set', args: { on: true } })).status).toBe(404);
    const offline = await t.api('POST', url, { name: 'set', args: { on: true } });
    expect(offline.status).toBe(409);
    expect(offline.body.error).toBe('device_offline');
    expect(offline.body.message).toContain('客廳');
  });
});
