// 虛擬板：不需要任何硬體，裝置一建立就在線，可下指令、可模擬外界輸入。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connectDevice, createTestApp, waitFor, type TestApp } from './helpers.js';

const BOARD = 'esp32-devkitc-38';
const COMPONENTS = [
  { id: 'lamp', type: 'relay', pins: { signal: 26 } },
  { id: 'door', type: 'switch', pins: { signal: 27 } },
  { id: 'room', type: 'dht22', pins: { data: 4 } },
  { id: 'soil', type: 'analog', pins: { signal: 34 } },
  { id: 'bell', type: 'buzzer', pins: { signal: 25 } },
];

let t: TestApp;
const getDevice = async (id = 'v1') => (await t.api('GET', `/api/devices/${id}`)).body.device;
const stateOf = async (componentId: string, id = 'v1') => (await getDevice(id)).states[componentId]?.state;

async function createVirtual(id = 'v1') {
  await t.api('POST', '/api/devices', { name: '測試板', boardId: BOARD, id });
  await t.api('PUT', `/api/devices/${id}/config`, { components: COMPONENTS });
  await waitFor(async () => Object.keys((await getDevice(id)).states).length === COMPONENTS.length, '虛擬板回報所有狀態');
}

beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

describe('虛擬板', () => {
  it('建立後立即在線並報到，套用設定後回報每個元件的初始狀態', async () => {
    await t.api('POST', '/api/devices', { name: '測試板', boardId: BOARD, id: 'v1' });
    const fresh = await waitFor(async () => {
      const d = await getDevice();
      return d.hello ? d : undefined;
    }, '虛擬板報到');
    expect(fresh).toMatchObject({ runtime: 'virtual', online: true, states: {} });
    expect(fresh.hello).toMatchObject({ firmware: 'virtual', chip: 'esp32', contractVersion: 1 });

    await t.api('PUT', '/api/devices/v1/config', { components: COMPONENTS });
    await waitFor(async () => Object.keys((await getDevice()).states).length === 5, '回報狀態');
    const d = await getDevice();
    expect(d.states.lamp.state).toEqual({ on: false });
    expect(d.states.room.state).toEqual({ temperature: 25, humidity: 60 });
    expect(d.states.soil.state).toEqual({ raw: 2048, ratio: 0.5001 });
  });

  it('下指令後狀態跟著改變', async () => {
    await createVirtual();
    const url = '/api/devices/v1/components/lamp/commands';
    expect((await t.api('POST', url, { name: 'set', args: { on: true } })).status).toBe(202);
    await waitFor(async () => (await stateOf('lamp')).on === true, '燈打開');
    await t.api('POST', url, { name: 'toggle' });
    await waitFor(async () => (await stateOf('lamp')).on === false, '燈關掉');
  });

  it('蜂鳴器響完自動停', async () => {
    await createVirtual();
    await t.api('POST', '/api/devices/v1/components/bell/commands', { name: 'beep', args: { durationMs: 80 } });
    await waitFor(async () => (await stateOf('bell')).on === true, '開始響');
    await waitFor(async () => (await stateOf('bell')).on === false, '自動停止');
  });

  it('模擬外界輸入：開關會產生事件，感測器更新讀值', async () => {
    await createVirtual();
    const sim = (cid: string, values: object) => t.api('POST', `/api/devices/v1/components/${cid}/simulate`, { values });

    expect((await sim('door', { on: true })).status).toBe(200);
    await waitFor(async () => (await stateOf('door')).on === true, '門打開');
    const events = await waitFor(async () => {
      const list = (await t.api('GET', '/api/devices/v1/events')).body.events;
      return list.length ? list : undefined;
    }, '事件');
    expect(events[0]).toMatchObject({ componentId: 'door', name: 'changed', payload: { on: true } });

    await sim('room', { temperature: 31.5, humidity: 72 });
    await waitFor(async () => (await stateOf('room')).temperature === 31.5, '溫度更新');
    expect(await stateOf('room')).toEqual({ temperature: 31.5, humidity: 72 });

    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await stateOf('soil')).ratio === 0.2, '類比更新');
    expect((await stateOf('soil')).raw).toBe(819);
  });

  it('不合理的模擬輸入回傳白話錯誤', async () => {
    await createVirtual();
    const sim = (cid: string, values: unknown) => t.api('POST', `/api/devices/v1/components/${cid}/simulate`, { values });
    const tooHot = await sim('room', { temperature: 500 });
    expect(tooHot.status).toBe(422);
    expect(tooHot.body.message).toContain('合理範圍');
    const actuator = await sim('lamp', { on: true });
    expect(actuator.status).toBe(422);
    expect(actuator.body.message).toContain('不能模擬輸入');
    expect((await sim('ghost', { on: true })).status).toBe(422);
    expect((await sim('door', 'x')).status).toBe(400);
    expect((await t.api('POST', '/api/devices/nope/components/door/simulate', { values: { on: true } })).status).toBe(404);
    expect((await stateOf('room')).temperature).toBe(25);
  });

  it('修改設定後，留下來的元件狀態不變，新增的出現，移除的消失', async () => {
    await createVirtual();
    await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'set', args: { on: true } });
    await waitFor(async () => (await stateOf('lamp')).on === true, '燈打開');
    await t.api('PUT', '/api/devices/v1/config', {
      components: [COMPONENTS[0], { id: 'fan', type: 'relay', pins: { signal: 32 } }],
    });
    await waitFor(async () => (await getDevice()).states.fan, '新元件出現');
    const d = await getDevice();
    expect(Object.keys(d.states).sort()).toEqual(['fan', 'lamp']);
    expect(d.states.lamp.state).toEqual({ on: true });
    expect(d.states.fan.state).toEqual({ on: false });
  });

  it('多塊虛擬板互不干擾', async () => {
    await createVirtual('v1');
    await createVirtual('v2');
    await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'set', args: { on: true } });
    await waitFor(async () => (await stateOf('lamp', 'v1')).on === true, 'v1 的燈打開');
    expect(await stateOf('lamp', 'v2')).toEqual({ on: false });
  });

  it('刪除後不再運作', async () => {
    await createVirtual();
    expect((await t.api('DELETE', '/api/devices/v1')).status).toBe(204);
    expect((await t.api('POST', '/api/devices/v1/components/door/simulate', { values: { on: true } })).status).toBe(404);
    // 同一個代號重新建立，是一塊全新的板子。
    await t.api('POST', '/api/devices', { name: '新的', boardId: BOARD, id: 'v1' });
    await waitFor(async () => (await getDevice()).hello, '新板報到');
    expect((await getDevice()).states).toEqual({});
  });
});

describe('虛擬 ↔ 實體', () => {
  it('轉為實體：虛擬板停止、裝置離線、狀態與設定保留，改由實體板接手', async () => {
    await t.close();
    t = await createTestApp({ mqttPort: 0 });
    await createVirtual();
    await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'set', args: { on: true } });
    await waitFor(async () => (await stateOf('lamp')).on === true, '燈打開');

    const { body } = await t.api('POST', '/api/devices/v1/runtime', { runtime: 'real' });
    expect(body.device).toMatchObject({ runtime: 'real', online: false, hello: null });
    expect(body.device.states.lamp.state).toEqual({ on: true });
    expect(body.device.config.components).toHaveLength(5);

    // 虛擬板已停：模擬輸入被拒絕，指令因離線被拒絕。
    const sim = await t.api('POST', '/api/devices/v1/components/door/simulate', { values: { on: true } });
    expect(sim.status).toBe(409);
    expect(sim.body.message).toContain('實體板');
    expect((await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'toggle' })).status).toBe(409);

    // 實體板用同一個身分連上，拿到同一份設定。
    const client = await connectDevice(t.app.broker.port!, 'v1', body.token);
    try {
      await waitFor(async () => (await getDevice()).online, '實體板上線');
      const configs: string[] = [];
      client.on('message', (_topic, payload) => configs.push(payload.toString()));
      await client.subscribeAsync('iot/v1/config', { qos: 1 });
      const config = JSON.parse(await waitFor(() => configs[0], '收到設定'));
      expect(config.components.map((c: { id: string }) => c.id)).toEqual(['lamp', 'door', 'room', 'soil', 'bell']);
    } finally {
      client.end(true);
    }
  });

  it('轉回虛擬：立刻恢復在線，並接續原本的狀態', async () => {
    await createVirtual();
    await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'set', args: { on: true } });
    await waitFor(async () => (await stateOf('lamp')).on === true, '燈打開');
    await t.api('POST', '/api/devices/v1/runtime', { runtime: 'real' });
    const { body } = await t.api('POST', '/api/devices/v1/runtime', { runtime: 'virtual' });
    expect(body.device).toMatchObject({ runtime: 'virtual', online: true, hasToken: false });
    await waitFor(async () => (await getDevice()).hello?.firmware === 'virtual', '虛擬板重新報到');
    expect(await stateOf('lamp')).toEqual({ on: true });
    await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'toggle' });
    await waitFor(async () => (await stateOf('lamp')).on === false, '燈關掉');
  });
});

describe('伺服器重啟', () => {
  it('虛擬板自動恢復運作並接續狀態', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iot-virtual-'));
    const dbPath = join(dir, 'test.db');
    try {
      await t.close();
      t = await createTestApp({ dbPath });
      await createVirtual();
      await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'set', args: { on: true } });
      await t.api('POST', '/api/devices/v1/components/room/simulate', { values: { temperature: 18 } });
      await waitFor(async () => (await stateOf('lamp')).on === true && (await stateOf('room')).temperature === 18, '狀態寫入');
      const cookie = t.cookie;
      await t.close();

      const { buildApp } = await import('../src/app.js');
      const app = await buildApp({ dbPath });
      const api: TestApp['api'] = async (method, url, body) => {
        const res = await app.inject({ method, url, headers: { cookie }, ...(body === undefined ? {} : { payload: body as object }) });
        return { status: res.statusCode, body: res.body ? res.json() : undefined };
      };
      t = { app, cookie, api, close: () => app.close() };

      const d = await getDevice();
      expect(d).toMatchObject({ runtime: 'virtual', online: true });
      expect(d.states.lamp.state).toEqual({ on: true });
      expect(d.states.room.state).toEqual({ temperature: 18, humidity: 60 });
      await t.api('POST', '/api/devices/v1/components/lamp/commands', { name: 'toggle' });
      await waitFor(async () => (await stateOf('lamp')).on === false, '重啟後仍可操作');
    } finally {
      await t.close();
      t = { ...t, close: async () => {} };
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
