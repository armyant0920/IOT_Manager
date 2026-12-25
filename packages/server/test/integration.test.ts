// 整合測試：用真正的 MQTT 客戶端扮演實體板，透過 TCP 連上內嵌 broker，
// 走完 報到 → 收設定 → 回報狀態 → 收指令 → 事件，並驗證權限與即時推播。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MqttClient } from 'mqtt';
import WebSocket from 'ws';
import { topicFor } from '@iot/core';
import type { LiveMessage } from '../src/hub.js';
import { connectDevice, createTestApp, waitFor, type TestApp } from './helpers.js';

const BOARD = 'esp32-devkitc-38';
const COMPONENTS = [
  { id: 'lamp', type: 'relay', pins: { signal: 26 } },
  { id: 'door', type: 'switch', pins: { signal: 27 } },
  { id: 'room', type: 'dht22', pins: { data: 4 } },
];

let t: TestApp;
let port: number;
const clients: MqttClient[] = [];
const sockets: WebSocket[] = [];

async function device(id: string, token: string, extra = {}): Promise<MqttClient> {
  const c = await connectDevice(port, id, token, extra);
  clients.push(c);
  return c;
}

/** 建立一台已轉為實體的裝置，回傳其權杖。 */
async function realDevice(id: string, components: unknown[] = COMPONENTS): Promise<string> {
  await t.api('POST', '/api/devices', { name: id, boardId: BOARD, id });
  await t.api('PUT', `/api/devices/${id}/config`, { components });
  return (await t.api('POST', `/api/devices/${id}/runtime`, { runtime: 'real' })).body.token as string;
}

function collect(client: MqttClient): { topic: string; payload: string; retain: boolean }[] {
  const received: { topic: string; payload: string; retain: boolean }[] = [];
  client.on('message', (topic, payload, packet) => received.push({ topic, payload: payload.toString(), retain: packet.retain }));
  return received;
}

const getDevice = async (id: string) => (await t.api('GET', `/api/devices/${id}`)).body.device;

beforeEach(async () => {
  t = await createTestApp({ mqttPort: 0 });
  port = t.app.broker.port!;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.end(true);
  for (const s of sockets.splice(0)) s.terminate();
  await t.close();
});

describe('完整流程', () => {
  it('報到 → 收設定 → 回報狀態 → 收指令 → 事件', async () => {
    const token = await realDevice('d1');
    expect((await getDevice('d1')).online).toBe(false);

    // 連線（帶 Last Will），平台應標為在線。
    const client = await device('d1', token, {
      will: { topic: topicFor('status', { deviceId: 'd1' }), payload: 'offline', qos: 1, retain: true },
    });
    await waitFor(async () => (await getDevice('d1')).online, '裝置上線');
    client.publish(topicFor('status', { deviceId: 'd1' }), 'online', { qos: 1, retain: true });

    // 報到。
    const hello = { contractVersion: 1, firmware: '0.1.0', chip: 'esp32', mac: 'AA:BB:CC:00:11:22', components: ['relay', 'switch', 'dht22'] };
    client.publish(topicFor('hello', { deviceId: 'd1' }), JSON.stringify(hello), { qos: 1 });
    await waitFor(async () => (await getDevice('d1')).hello, '收到報到');
    expect((await getDevice('d1')).hello).toEqual(hello);

    // 訂閱後立刻收到保留的設定。
    const received = collect(client);
    await client.subscribeAsync([topicFor('config', { deviceId: 'd1' }), 'iot/d1/cmd/+'], { qos: 1 });
    const configMsg = await waitFor(() => received.find((m) => m.topic === 'iot/d1/config'), '收到設定');
    expect(configMsg.retain).toBe(true);
    const config = JSON.parse(configMsg.payload);
    expect(config.version).toBe(2);
    expect(config.components[0]).toEqual({ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } });

    // 回報狀態。
    client.publish(topicFor('state', { deviceId: 'd1', componentId: 'lamp' }), JSON.stringify({ on: false }), { qos: 1, retain: true });
    client.publish(topicFor('state', { deviceId: 'd1', componentId: 'room' }), JSON.stringify({ temperature: 23.5, humidity: 61 }), { qos: 1, retain: true });
    await waitFor(async () => (await getDevice('d1')).states.room.state.temperature === 23.5, '收到溫溼度');
    const states = (await getDevice('d1')).states;
    expect(states.lamp.state).toEqual({ on: false });
    expect(states.room.state).toEqual({ temperature: 23.5, humidity: 61 });

    // 平台下指令，裝置收到後回報新狀態。
    const sent = await t.api('POST', '/api/devices/d1/components/lamp/commands', { name: 'set', args: { on: true } });
    expect(sent.status).toBe(202);
    const cmdMsg = await waitFor(() => received.find((m) => m.topic === 'iot/d1/cmd/lamp'), '收到指令');
    expect(cmdMsg.retain).toBe(false);
    expect(JSON.parse(cmdMsg.payload)).toEqual({ id: sent.body.commandId, name: 'set', args: { on: true } });
    client.publish(topicFor('state', { deviceId: 'd1', componentId: 'lamp' }), JSON.stringify({ on: true }), { qos: 1, retain: true });
    await waitFor(async () => (await getDevice('d1')).states.lamp.state.on === true, '狀態更新為開');

    // 事件。
    client.publish(topicFor('event', { deviceId: 'd1', componentId: 'door' }), JSON.stringify({ name: 'changed', payload: { on: true } }), { qos: 1 });
    const events = await waitFor(async () => {
      const list = (await t.api('GET', '/api/devices/d1/events')).body.events;
      return list.length > 0 ? list : undefined;
    }, '收到事件');
    expect(events[0]).toMatchObject({ componentId: 'door', name: 'changed', payload: { on: true } });

    // 修改設定後，已連線的裝置收到新版本。
    await t.api('PUT', '/api/devices/d1/config', { components: COMPONENTS.slice(0, 1) });
    const updated = await waitFor(() => received.find((m) => m.topic === 'iot/d1/config' && JSON.parse(m.payload).version === 3), '收到新設定');
    expect(JSON.parse(updated.payload).components).toHaveLength(1);
    // 被移除的元件，其狀態也清掉了。
    expect(Object.keys((await getDevice('d1')).states)).toEqual(['lamp']);

    // 斷線後標為離線，指令被拒絕。
    client.end(true);
    await waitFor(async () => (await getDevice('d1')).online === false, '裝置離線');
    expect((await t.api('POST', '/api/devices/d1/components/lamp/commands', { name: 'toggle' })).status).toBe(409);
  });
});

describe('連線驗證', () => {
  it('權杖錯誤、裝置不存在、虛擬板、clientId 不符，一律拒絕', async () => {
    const token = await realDevice('d1');
    await t.api('POST', '/api/devices', { name: 'v', boardId: BOARD, id: 'virtual1' });

    await expect(connectDevice(port, 'd1', 'wrong-token')).rejects.toThrow();
    await expect(connectDevice(port, 'ghost', token)).rejects.toThrow();
    await expect(connectDevice(port, 'virtual1', token)).rejects.toThrow();
    await expect(connectDevice(port, 'd1', token, { clientId: 'someone-else' })).rejects.toThrow();
    await expect(connectDevice(port, 'd1', token, { username: undefined, password: undefined } as never)).rejects.toThrow();
    expect((await getDevice('d1')).online).toBe(false);
  });

  it('轉回虛擬時踢掉實體板，舊權杖不能再連', async () => {
    const token = await realDevice('d1');
    const client = await device('d1', token);
    await waitFor(async () => (await getDevice('d1')).online, '上線');
    let closed = false;
    client.on('close', () => (closed = true));

    await t.api('POST', '/api/devices/d1/runtime', { runtime: 'virtual' });
    await waitFor(() => closed, '連線被中斷');
    await expect(connectDevice(port, 'd1', token)).rejects.toThrow();
    // 實體板的斷線事件不可把已接手的虛擬板標成離線。
    await new Promise((r) => setTimeout(r, 100));
    const d = await getDevice('d1');
    expect(d).toMatchObject({ runtime: 'virtual', online: true });
    expect(d.hello.firmware).toBe('virtual');
  });

  it('刪除裝置時踢掉連線', async () => {
    const token = await realDevice('d1');
    const client = await device('d1', token);
    let closed = false;
    client.on('close', () => (closed = true));
    await t.api('DELETE', '/api/devices/d1');
    await waitFor(() => closed, '連線被中斷');
    await expect(connectDevice(port, 'd1', token)).rejects.toThrow();
  });

  it('同一台裝置重新連線後仍為在線', async () => {
    const token = await realDevice('d1');
    await device('d1', token);
    await waitFor(async () => (await getDevice('d1')).online, '上線');
    // 第二條連線用同一個 clientId，broker 會踢掉第一條。
    await device('d1', token);
    await new Promise((r) => setTimeout(r, 100));
    expect((await getDevice('d1')).online).toBe(true);
  });
});

describe('權限隔離', () => {
  it('裝置不能訂閱別台的主題，也收不到別台的設定與指令', async () => {
    const token1 = await realDevice('d1');
    const token2 = await realDevice('d2');
    const spy = await device('d1', token1);
    const victim = await device('d2', token2);
    await victim.subscribeAsync('iot/d2/cmd/+', { qos: 1 });
    await waitFor(async () => (await getDevice('d2')).online, 'd2 上線');

    const received = collect(spy);
    for (const filter of ['iot/d2/config', 'iot/d2/cmd/+', 'iot/+/config', 'iot/#', '#', 'iot/d2/state/+']) {
      const granted = await spy.subscribeAsync(filter, { qos: 1 }).then(
        (g) => g,
        () => [],
      );
      // 被拒絕的訂閱：SUBACK 回 128，或 mqtt.js 直接回報錯誤。
      expect(granted.every((g) => g.qos === 128), filter).toBe(true);
    }
    await t.api('POST', '/api/devices/d2/components/lamp/commands', { name: 'set', args: { on: true } });
    await t.api('PUT', '/api/devices/d2/config', { components: [] });
    await new Promise((r) => setTimeout(r, 150));
    expect(received).toEqual([]);
  });

  it('裝置不能冒充別台回報狀態，也不能自己發指令或設定', async () => {
    const token1 = await realDevice('d1');
    await realDevice('d2');
    const attacker = await device('d1', token1);
    attacker.on('error', () => {});

    // d2 的燈原本是關的（建立時由虛擬板回報的初始狀態）。
    expect((await getDevice('d2')).states.lamp.state).toEqual({ on: false });
    attacker.publish('iot/d2/state/lamp', JSON.stringify({ on: true }), { qos: 0 });
    await new Promise((r) => setTimeout(r, 150));
    expect((await getDevice('d2')).states.lamp.state).toEqual({ on: false });

    // 下行主題（即使是自己的）也不允許裝置發布。
    const self = await device('d1', token1);
    self.on('error', () => {});
    const received = collect(self);
    await self.subscribeAsync(['iot/d1/cmd/+', 'iot/d1/config'], { qos: 1 });
    await waitFor(() => received.find((m) => m.topic === 'iot/d1/config'), '收到保留設定');
    const before = received.length;
    const other = await device('d1', token1).catch(() => undefined);
    other?.on('error', () => {});
    other?.publish('iot/d1/cmd/lamp', JSON.stringify({ id: 'x', name: 'set', args: { on: true } }), { qos: 0 });
    other?.publish('iot/d1/config', JSON.stringify({ version: 99, components: [] }), { qos: 0, retain: true });
    await new Promise((r) => setTimeout(r, 150));
    expect(received.slice(before).filter((m) => m.topic !== 'iot/d1/config' || JSON.parse(m.payload).version === 99)).toEqual([]);
  });
});

describe('不符合合約的訊息', () => {
  it('狀態格式錯誤、不存在的元件、不是 JSON，都不會寫入', async () => {
    const token = await realDevice('d1');
    const client = await device('d1', token);
    client.publish('iot/d1/state/lamp', JSON.stringify({ on: 'yes' }), { qos: 1 });
    client.publish('iot/d1/state/lamp', 'not json', { qos: 1 });
    client.publish('iot/d1/state/ghost', JSON.stringify({ on: true }), { qos: 1 });
    client.publish('iot/d1/event/door', JSON.stringify({ name: 'nope', payload: {} }), { qos: 1 });
    client.publish('iot/d1/event/lamp', JSON.stringify({ name: 'changed', payload: { on: true } }), { qos: 1 });
    client.publish('iot/d1/hello', JSON.stringify({ firmware: 'x' }), { qos: 1 });
    // 最後送一筆合法的當作同步點。
    await client.publishAsync('iot/d1/state/room', JSON.stringify({ temperature: 20, humidity: 50 }), { qos: 1 });
    await waitFor(async () => (await getDevice('d1')).states.room.state.temperature === 20, '合法狀態寫入');
    const d = await getDevice('d1');
    // 其餘元件仍是轉為實體前的狀態，沒有被不合格的訊息改掉。
    expect(d.states.lamp.state).toEqual({ on: false });
    expect(d.states.door.state).toEqual({ on: false });
    expect(Object.keys(d.states).sort()).toEqual(['door', 'lamp', 'room']);
    expect(d.hello).toBeNull();
    expect((await t.api('GET', '/api/devices/d1/events')).body.events).toEqual([]);
  });
});

describe('WebSocket 即時推播', () => {
  async function openSocket(headers: Record<string, string>): Promise<{ ws: WebSocket; messages: LiveMessage[] }> {
    const address = await t.app.listen({ host: '127.0.0.1', port: 0 });
    const ws = new WebSocket(`${address.replace('http', 'ws')}/api/ws`, { headers });
    sockets.push(ws);
    const messages: LiveMessage[] = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as LiveMessage));
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return { ws, messages };
  }

  it('未登入不能連', async () => {
    await expect(openSocket({})).rejects.toThrow(/401/);
  });

  it('上線、狀態、事件、離線都會推播', async () => {
    const token = await realDevice('d1');
    const { messages } = await openSocket({ cookie: t.cookie });

    const client = await device('d1', token);
    await waitFor(() => messages.find((m) => m.type === 'device.online' && m.online), '推播上線');
    client.publish('iot/d1/state/lamp', JSON.stringify({ on: true }), { qos: 1 });
    const state = await waitFor(() => messages.find((m) => m.type === 'component.state'), '推播狀態');
    expect(state).toMatchObject({ deviceId: 'd1', componentId: 'lamp', state: { on: true } });
    client.publish('iot/d1/event/door', JSON.stringify({ name: 'changed', payload: { on: false } }), { qos: 1 });
    const event = await waitFor(() => messages.find((m) => m.type === 'component.event'), '推播事件');
    expect(event).toMatchObject({ componentId: 'door', name: 'changed', payload: { on: false } });
    client.end(true);
    await waitFor(() => messages.find((m) => m.type === 'device.online' && !m.online), '推播離線');
  });
});

describe('伺服器重啟', () => {
  it('資料保留；在線狀態重設；設定重新發布成保留訊息', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'iot-db-'));
    const dbPath = join(dir, 'test.db');
    try {
      await t.close();
      t = await createTestApp({ mqttPort: 0, dbPath });
      port = t.app.broker.port!;
      const token = await realDevice('d1');
      await device('d1', token);
      await waitFor(async () => (await getDevice('d1')).online, '上線');
      for (const c of clients.splice(0)) c.end(true);
      // 模擬當機：不等斷線事件處理就關閉。
      await t.app.close();

      const { buildApp } = await import('../src/app.js');
      const app2 = await buildApp({ mqttPort: 0, dbPath });
      t = { ...t, app: app2, close: () => app2.close(), api: async (method, url, body) => {
        const res = await app2.inject({ method, url, headers: { cookie: t.cookie }, ...(body === undefined ? {} : { payload: body as object }) });
        return { status: res.statusCode, body: res.body ? res.json() : undefined };
      } };
      port = app2.broker.port!;

      const d = await getDevice('d1');
      expect(d.online).toBe(false);
      expect(d.config.components).toHaveLength(3);
      // 舊權杖在重啟後仍有效，連上後訂閱就能拿到設定。
      const client = await device('d1', token);
      const received = collect(client);
      await client.subscribeAsync('iot/d1/config', { qos: 1 });
      const msg = await waitFor(() => received.find((m) => m.topic === 'iot/d1/config'), '重啟後收到設定');
      expect(JSON.parse(msg.payload).version).toBe(2);
    } finally {
      for (const c of clients.splice(0)) c.end(true);
      await t.close();
      rmSync(dir, { recursive: true, force: true });
      // afterEach 還會再呼叫一次 close；給它一個不做事的版本。
      t = { ...t, close: async () => {} };
    }
  });
});
