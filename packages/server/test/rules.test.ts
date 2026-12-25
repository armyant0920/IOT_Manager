// 規則引擎、通知與歷史：全部用虛擬板驅動，不需要硬體。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NotificationView, RunView } from '@iot/core';
import { buildApp } from '../src/app.js';
import type { PushSender } from '../src/notifications.js';
import { ADMIN, createTestApp, waitFor, type TestApp } from './helpers.js';

const BOARD = 'esp32-devkitc-38';
const COMPONENTS = [
  { id: 'pump', type: 'relay', pins: { signal: 26 } },
  { id: 'soil', type: 'analog', pins: { signal: 34 } },
  { id: 'door', type: 'switch', pins: { signal: 27 } },
  { id: 'room', type: 'dht22', pins: { data: 4 } },
];

let t: TestApp;
const stateOf = async (cid: string) => (await t.api('GET', '/api/devices/d1')).body.device.states[cid]?.state;
const sim = (cid: string, values: object) => t.api('POST', `/api/devices/d1/components/${cid}/simulate`, { values });
const runsOf = async (id: string): Promise<RunView[]> => (await t.api('GET', `/api/rules/${id}/runs`)).body.runs;
const notes = async (): Promise<NotificationView[]> => (await t.api('GET', '/api/notifications')).body.notifications;

async function setupDevice() {
  await t.api('POST', '/api/devices', { name: '陽台', boardId: BOARD, id: 'd1' });
  await t.api('PUT', '/api/devices/d1/config', { components: COMPONENTS, labels: { pump: '水泵', soil: '土壤' } });
  await waitFor(async () => Object.keys((await t.api('GET', '/api/devices/d1')).body.device.states).length === 4, '虛擬板就緒');
}

const pumpOn = { type: 'command', deviceId: 'd1', componentId: 'pump', name: 'set', args: { on: true } };
const pumpOff = { type: 'command', deviceId: 'd1', componentId: 'pump', name: 'set', args: { on: false } };
const dryTrigger = { type: 'state', deviceId: 'd1', componentId: 'soil', field: 'ratio', op: 'lt', value: 0.3 };

async function createRule(rule: object): Promise<string> {
  const res = await t.api('POST', '/api/rules', rule);
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return res.body.rule.id;
}

beforeEach(async () => {
  t = await createTestApp({ timeZone: 'Asia/Taipei' });
  await setupDevice();
});
afterEach(() => t.close());

describe('規則管理', () => {
  it('新增、列出、修改、刪除', async () => {
    const created = await t.api('POST', '/api/rules', { name: '澆水', trigger: dryTrigger, actions: [pumpOn] });
    expect(created.status).toBe(201);
    expect(created.body.rule).toMatchObject({ name: '澆水', enabled: true, conditions: [], cooldownSec: 0, lastRun: null });
    const id = created.body.rule.id;
    expect(id).toMatch(/^rule-[0-9a-f]{10}$/);

    const list = await t.api('GET', '/api/rules');
    expect(list.body.rules).toHaveLength(1);
    expect(list.body.timeZone).toBe('Asia/Taipei');

    const updated = await t.api('PUT', `/api/rules/${id}`, { name: '澆水（停用）', enabled: false, trigger: dryTrigger, actions: [pumpOn] });
    expect(updated.body.rule).toMatchObject({ name: '澆水（停用）', enabled: false });

    expect((await t.api('DELETE', `/api/rules/${id}`)).status).toBe(204);
    expect((await t.api('GET', '/api/rules')).body.rules).toEqual([]);
    expect((await t.api('PUT', `/api/rules/${id}`, { name: 'x', trigger: dryTrigger, actions: [pumpOn] })).status).toBe(404);
  });

  it('不合格的規則不儲存，並以白話說明', async () => {
    const res = await t.api('POST', '/api/rules', { name: '壞的', trigger: { ...dryTrigger, componentId: 'ghost' }, actions: [pumpOn] });
    expect(res.status).toBe(422);
    expect(res.body.message).toContain('「陽台」上沒有元件「ghost」');
    expect((await t.api('GET', '/api/rules')).body.rules).toEqual([]);
  });

  it('未登入不能存取', async () => {
    for (const [method, url] of [['GET', '/api/rules'], ['POST', '/api/rules'], ['GET', '/api/notifications'], ['GET', '/api/push/key']] as const) {
      expect((await t.app.inject({ method, url })).statusCode, url).toBe(401);
    }
  });
});

describe('狀態觸發', () => {
  it('數值「變成」符合條件時執行一次：開泵 → 等待 → 關泵 → 通知', async () => {
    const id = await createRule({ name: '自動澆水', trigger: dryTrigger, actions: [pumpOn, { type: 'delay', seconds: 0.15 }, pumpOff, { type: 'notify', message: '已經澆水' }] });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await stateOf('pump')).on === true, '水泵打開');
    await waitFor(async () => (await stateOf('pump')).on === false, '水泵關閉');
    const runs = await waitFor(async () => { const r = await runsOf(id); return r.length ? r : undefined; }, '執行紀錄');
    expect(runs[0]).toMatchObject({ reason: 'state', status: 'ok', detail: '' });
    expect(runs[0]!.finishedAt - runs[0]!.startedAt).toBeGreaterThanOrEqual(140);
    expect((await notes())[0]).toMatchObject({ title: '自動澆水', body: '已經澆水', read: false });
    expect((await t.api('GET', '/api/rules')).body.rules[0].lastRun.status).toBe('ok');
  });

  it('持續符合不重複執行；回到不符合後再次符合才會再執行', async () => {
    const id = await createRule({ name: '提醒', trigger: dryTrigger, actions: [{ type: 'notify', message: '太乾了' }] });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await runsOf(id)).length === 1, '第一次');
    await sim('soil', { ratio: 0.1 });
    await sim('soil', { ratio: 0.25 });
    await waitFor(async () => (await stateOf('soil')).raw === Math.round(0.25 * 4095), '狀態更新');
    expect(await runsOf(id)).toHaveLength(1);
    await sim('soil', { ratio: 0.8 });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await runsOf(id)).length === 2, '第二次');
  });

  it('建立規則時就已經符合條件：不會立刻執行', async () => {
    await sim('soil', { ratio: 0.1 });
    await waitFor(async () => (await stateOf('soil')).ratio < 0.3, '土壤變乾');
    const id = await createRule({ name: '提醒', trigger: dryTrigger, actions: [{ type: 'notify', message: '太乾了' }] });
    await sim('soil', { ratio: 0.05 });
    await new Promise((r) => setTimeout(r, 100));
    expect(await runsOf(id)).toEqual([]);
  });

  it('停用的規則不執行；重新啟用後要再次「變成」符合才執行', async () => {
    const rule = { name: '提醒', trigger: dryTrigger, actions: [{ type: 'notify', message: '太乾了' }] };
    const id = await createRule({ ...rule, enabled: false });
    await sim('soil', { ratio: 0.2 });
    await new Promise((r) => setTimeout(r, 100));
    expect(await runsOf(id)).toEqual([]);
    await t.api('PUT', `/api/rules/${id}`, { ...rule, enabled: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(await runsOf(id)).toEqual([]);
    await sim('soil', { ratio: 0.9 });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await runsOf(id)).length === 1, '執行');
  });

  it('開關狀態也可以當觸發', async () => {
    const id = await createRule({ name: '開門開燈', trigger: { type: 'state', deviceId: 'd1', componentId: 'door', field: 'on', op: 'eq', value: true }, actions: [pumpOn] });
    await sim('door', { on: true });
    await waitFor(async () => (await stateOf('pump')).on === true, '動作');
    expect((await runsOf(id))[0]!.reason).toBe('state');
  });
});

describe('事件觸發、附加條件、冷卻', () => {
  it('元件發出事件時執行', async () => {
    const id = await createRule({ name: '門動了', trigger: { type: 'event', deviceId: 'd1', componentId: 'door', name: 'changed' }, actions: [{ type: 'notify', message: '門的狀態變了' }] });
    await sim('door', { on: true });
    await sim('door', { on: false });
    await waitFor(async () => (await runsOf(id)).length === 2, '兩次');
    expect((await runsOf(id)).every((r) => r.reason === 'event' && r.status === 'ok')).toBe(true);
  });

  it('附加條件不成立時略過並記錄原因；成立時執行', async () => {
    const hot = { type: 'state', deviceId: 'd1', componentId: 'room', field: 'temperature', op: 'gt', value: 30 };
    const id = await createRule({ name: '熱才澆', trigger: dryTrigger, conditions: [hot], actions: [pumpOn] });
    await sim('soil', { ratio: 0.2 });
    const skipped = await waitFor(async () => { const r = await runsOf(id); return r.length ? r : undefined; }, '略過紀錄');
    expect(skipped[0]).toMatchObject({ status: 'skipped', detail: '附加條件不成立。' });
    expect((await stateOf('pump')).on).toBe(false);

    await sim('room', { temperature: 33 });
    await sim('soil', { ratio: 0.9 });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await stateOf('pump')).on === true, '執行');
  });

  it('時段條件：全天成立；排除現在的時段則略過', async () => {
    const always = await createRule({ name: 'A', trigger: dryTrigger, conditions: [{ type: 'time_between', from: '00:00', to: '00:00' }], actions: [{ type: 'notify', message: 'A' }] });
    // 「現在」所在的那一分鐘之後一小時起、長度一小時的時段，一定不包含現在。
    const now = new Date(Date.now() + 8 * 3600_000); // 台北時間
    const hh = (h: number) => String((now.getUTCHours() + h) % 24).padStart(2, '0');
    const never = await createRule({ name: 'B', trigger: dryTrigger, conditions: [{ type: 'time_between', from: `${hh(2)}:00`, to: `${hh(3)}:00` }], actions: [{ type: 'notify', message: 'B' }] });
    await sim('soil', { ratio: 0.2 });
    await waitFor(async () => (await runsOf(always)).length === 1 && (await runsOf(never)).length === 1, '兩條都有紀錄');
    expect((await runsOf(always))[0]!.status).toBe('ok');
    expect((await runsOf(never))[0]!.status).toBe('skipped');
  });

  it('冷卻時間內不再執行，也不留紀錄', async () => {
    const id = await createRule({ name: '提醒', trigger: dryTrigger, cooldownSec: 60, actions: [{ type: 'notify', message: '太乾了' }] });
    for (let i = 0; i < 3; i++) {
      await sim('soil', { ratio: 0.9 });
      await sim('soil', { ratio: 0.2 });
    }
    await waitFor(async () => (await runsOf(id)).length >= 1, '第一次');
    await new Promise((r) => setTimeout(r, 100));
    expect(await runsOf(id)).toHaveLength(1);
    expect(await notes()).toHaveLength(1);
  });

  it('上一次還在等待時，新的觸發被略過', async () => {
    const id = await createRule({ name: '慢', trigger: { type: 'event', deviceId: 'd1', componentId: 'door', name: 'changed' }, actions: [pumpOn, { type: 'delay', seconds: 0.3 }, pumpOff] });
    await sim('door', { on: true });
    await waitFor(async () => (await stateOf('pump')).on === true, '開始執行');
    await sim('door', { on: false });
    const runs = await waitFor(async () => { const r = await runsOf(id); return r.length === 2 ? r : undefined; }, '兩筆紀錄');
    expect(runs.map((r) => r.status).sort()).toEqual(['ok', 'skipped']);
    expect(runs.find((r) => r.status === 'skipped')!.detail).toBe('上一次還沒執行完。');
  });
});

describe('定時觸發', () => {
  const at = (iso: string) => new Date(iso);

  it('到了指定的星期與時間（伺服器時區）執行，同一分鐘只執行一次', async () => {
    // 2026-12-25 是週五；UTC 11:00 = 台北 19:00。
    const id = await createRule({ name: '晚上開', trigger: { type: 'time', at: '19:00', days: [5] }, actions: [pumpOn] });
    t.app.rules.tick(at('2026-12-25T10:59:30Z'));
    await new Promise((r) => setTimeout(r, 50));
    expect(await runsOf(id)).toEqual([]);

    t.app.rules.tick(at('2026-12-25T11:00:05Z'));
    t.app.rules.tick(at('2026-12-25T11:00:20Z'));
    t.app.rules.tick(at('2026-12-25T11:00:50Z'));
    await waitFor(async () => (await stateOf('pump')).on === true, '執行');
    await new Promise((r) => setTimeout(r, 50));
    expect(await runsOf(id)).toHaveLength(1);
    expect((await runsOf(id))[0]!.reason).toBe('time');

    // 隔天週六同一時間：不在指定的星期。
    t.app.rules.tick(at('2026-12-26T11:00:05Z'));
    // 下週五：再執行一次。
    t.app.rules.tick(at('2027-01-01T11:00:05Z'));
    await waitFor(async () => (await runsOf(id)).length === 2, '下週再執行');
  });

  it('時區換日：台北的週六早上是 UTC 的週五晚上', async () => {
    const id = await createRule({ name: '週六早上', trigger: { type: 'time', at: '07:30', days: [6] }, actions: [{ type: 'notify', message: '早' }] });
    t.app.rules.tick(at('2026-12-25T23:30:00Z'));
    await waitFor(async () => (await runsOf(id)).length === 1, '執行');
  });

  it('停用的定時規則不執行', async () => {
    const id = await createRule({ name: 'x', enabled: false, trigger: { type: 'time', at: '19:00', days: [5] }, actions: [pumpOn] });
    t.app.rules.tick(at('2026-12-25T11:00:05Z'));
    await new Promise((r) => setTimeout(r, 50));
    expect(await runsOf(id)).toEqual([]);
  });
});

describe('手動執行與失敗', () => {
  it('立即執行一次：不看觸發與附加條件', async () => {
    const never = { type: 'state', deviceId: 'd1', componentId: 'room', field: 'temperature', op: 'gt', value: 70 };
    const id = await createRule({ name: '測試', trigger: dryTrigger, conditions: [never], actions: [pumpOn] });
    const res = await t.api('POST', `/api/rules/${id}/run`);
    expect(res.status).toBe(200);
    expect(res.body.run).toMatchObject({ reason: 'manual', status: 'ok' });
    await waitFor(async () => (await stateOf('pump')).on === true, '動作');
  });

  it('動作失敗（裝置離線）時中止後續動作，並記下白話原因', async () => {
    const id = await createRule({ name: '測試', trigger: dryTrigger, actions: [{ type: 'notify', message: '開始' }, pumpOn, { type: 'notify', message: '不該出現' }] });
    await t.api('POST', '/api/devices/d1/runtime', { runtime: 'real' });
    const res = await t.api('POST', `/api/rules/${id}/run`);
    expect(res.body.run.status).toBe('failed');
    expect(res.body.run.detail).toContain('第 2 個動作失敗');
    expect(res.body.run.detail).toContain('不在線上');
    expect((await notes()).map((n) => n.body)).toEqual(['開始']);
  });

  it('規則提到的元件後來被移除：執行時失敗並說明，不會當掉', async () => {
    const id = await createRule({ name: '測試', trigger: { type: 'time', at: '08:00', days: [1] }, actions: [pumpOn] });
    await t.api('PUT', '/api/devices/d1/config', { components: COMPONENTS.slice(1) });
    const res = await t.api('POST', `/api/rules/${id}/run`);
    expect(res.body.run.status).toBe('failed');
    expect(res.body.run.detail).toContain('pump');
  });

  it('等待期間規則被修改或刪除：中斷，不會照舊內容做完', async () => {
    const rule = { name: '慢', trigger: dryTrigger, actions: [pumpOn, { type: 'delay', seconds: 5 }, pumpOff] };
    const id = await createRule(rule);
    const running = t.api('POST', `/api/rules/${id}/run`);
    await waitFor(async () => (await stateOf('pump')).on === true, '開始執行');
    expect((await t.api('POST', `/api/rules/${id}/run`)).status).toBe(409);
    await t.api('PUT', `/api/rules/${id}`, { ...rule, enabled: false });
    const res = await running;
    expect(res.body.run.status).toBe('failed');
    expect(res.body.run.detail).toContain('已中斷');
    // 沒有等滿 5 秒。
    expect(res.body.run.finishedAt - res.body.run.startedAt).toBeLessThan(3000);
  });
});

describe('通知與推播', () => {
  it('列出、未讀數、全部標為已讀', async () => {
    await t.app.notifications.notify('標題一', '內容一');
    await t.app.notifications.notify('標題二', '內容二');
    let list = (await t.api('GET', '/api/notifications')).body;
    expect(list.unread).toBe(2);
    expect(list.notifications.map((n: NotificationView) => n.title)).toEqual(['標題二', '標題一']);
    expect((await t.api('POST', '/api/notifications/read')).status).toBe(200);
    list = (await t.api('GET', '/api/notifications')).body;
    expect(list.unread).toBe(0);
    expect(list.notifications.every((n: NotificationView) => n.read)).toBe(true);
  });

  it('有訂閱的裝置會收到推播；失效的訂閱自動移除；推播失敗不影響通知', async () => {
    await t.close();
    const sent: { endpoint: string; payload: string }[] = [];
    const sender: PushSender = async (subscription, payload) => {
      const endpoint = (subscription as { endpoint: string }).endpoint;
      sent.push({ endpoint, payload });
      if (endpoint.includes('broken')) throw new Error('network down');
      return { gone: endpoint.includes('expired') };
    };
    const app = await buildApp({}, { pushSender: sender });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
    t = { app, cookie, close: () => app.close(), api: async (method, url, body) => {
      const res = await app.inject({ method, url, headers: { cookie }, ...(body === undefined ? {} : { payload: body as object }) });
      return { status: res.statusCode, body: res.body ? res.json() : undefined };
    } };

    const key = (await t.api('GET', '/api/push/key')).body;
    expect(key.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    expect((await t.api('GET', '/api/push/key')).body.publicKey).toBe(key.publicKey);

    const sub = (name: string) => ({ subscription: { endpoint: `https://push.example/${name}`, keys: { p256dh: 'p', auth: 'a' } } });
    for (const name of ['phone', 'expired', 'broken']) expect((await t.api('POST', '/api/push/subscriptions', sub(name))).status).toBe(201);
    expect((await t.api('POST', '/api/push/subscriptions', sub('phone'))).status).toBe(201); // 重複訂閱不會變兩筆
    expect((await t.api('GET', '/api/push/key')).body.subscriptions).toBe(3);
    expect((await t.api('POST', '/api/push/subscriptions', { subscription: { endpoint: 'http://insecure/', keys: { p256dh: 'p', auth: 'a' } } })).status).toBe(400);

    await app.notifications.notify('自動澆水', '已經澆水');
    expect(sent.map((s) => s.endpoint).sort()).toEqual(['https://push.example/broken', 'https://push.example/expired', 'https://push.example/phone']);
    expect(JSON.parse(sent[0]!.payload)).toEqual({ title: '自動澆水', body: '已經澆水' });
    expect((await t.api('GET', '/api/notifications')).body.notifications).toHaveLength(1);
    // expired 被移除，broken（暫時性失敗）保留。
    expect((await t.api('GET', '/api/push/key')).body.subscriptions).toBe(2);

    expect((await t.api('DELETE', '/api/push/subscriptions', { endpoint: 'https://push.example/phone' })).status).toBe(204);
    expect((await t.api('GET', '/api/push/key')).body.subscriptions).toBe(1);
  });

  it('推播金鑰重啟後不變（否則手機上的訂閱會全部失效）', async () => {
    await t.close();
    const dir = mkdtempSync(join(tmpdir(), 'iot-push-'));
    try {
      const dbPath = join(dir, 'x.db');
      let app = await buildApp({ dbPath });
      const first = app.notifications.pushKeys().publicKey;
      await app.close();
      app = await buildApp({ dbPath });
      expect(app.notifications.pushKeys().publicKey).toBe(first);
      t = { ...t, app, close: () => app.close() };
    } finally {
      await t.close();
      t = { ...t, close: async () => {} };
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('歷史紀錄', () => {
  const history = async (cid: string, field: string, hours = 1) =>
    (await t.api('GET', `/api/devices/d1/components/${cid}/history?field=${field}&hours=${hours}`)).body.points as { at: number; value: number; min: number; max: number }[];

  it('記錄數值與開關的變化；值沒變不重複記', async () => {
    await sim('room', { temperature: 20 });
    await sim('room', { temperature: 30 });
    await sim('room', { temperature: 30 });
    await waitFor(async () => (await stateOf('room')).temperature === 30, '更新');
    const temps = await history('room', 'temperature');
    // 初始 25、20、30 各一筆（第二次的 30 沒變，不重複記）；筆數少時原樣回傳。
    expect(temps.map((p) => p.value)).toEqual([25, 20, 30]);
    expect(temps.every((p) => p.min === p.value && p.max === p.value)).toBe(true);

    await t.api('POST', '/api/devices/d1/components/pump/commands', { name: 'set', args: { on: true } });
    await waitFor(async () => (await stateOf('pump')).on === true, '開');
    const pump = await history('pump', 'on');
    expect(pump.map((p) => p.value)).toEqual([0, 1]);
  });

  it('筆數很多時壓縮成固定數量的區段，保留每段的平均、最小、最大', async () => {
    const now = Date.now();
    // 一小時內 600 筆、鋸齒狀的數值。
    for (let i = 0; i < 600; i++) t.app.history.record('d1', 'saw', { v: i % 2 === 0 ? 10 : 20 }, now - 3600_000 + i * 6000 + 1);
    const points = await history('saw', 'v', 1);
    expect(points.length).toBeLessThanOrEqual(120);
    expect(points.length).toBeGreaterThan(100);
    // 每個區段約有 5 筆（10 與 20 交錯），所以平均落在兩者之間，最小與最大都保留下來。
    for (const p of points.slice(1, -1)) {
      expect(p.min).toBe(10);
      expect(p.max).toBe(20);
      expect(p.value).toBeGreaterThan(13);
      expect(p.value).toBeLessThan(17);
    }
    expect(points.map((p) => p.at)).toEqual([...points.map((p) => p.at)].sort((a, b) => a - b));
  });

  it('依時間分成多個區段，並只回傳指定範圍內的資料', async () => {
    const now = Date.now();
    t.app.history.record('d1', 'room', { temperature: 10 }, now - 50 * 60_000);
    t.app.history.record('d1', 'room', { temperature: 12 }, now - 30 * 60_000);
    t.app.history.record('d1', 'room', { temperature: 99 }, now - 5 * 3600_000);
    const lastHour = await history('room', 'temperature', 1);
    expect(lastHour.map((p) => p.value).slice(0, 2)).toEqual([10, 12]);
    expect(lastHour.every((p) => p.value !== 99)).toBe(true);
    expect(lastHour.map((p) => p.at)).toEqual([...lastHour.map((p) => p.at)].sort((a, b) => a - b));
    expect((await history('room', 'temperature', 6)).some((p) => p.max === 99)).toBe(true);
  });

  it('值沒變時隔一段時間仍會記一筆；超過保存期限的會清掉', async () => {
    const now = Date.now();
    t.app.history.record('d1', 'x', { v: 5 }, now - 20 * 60_000);
    t.app.history.record('d1', 'x', { v: 5 }, now - 19 * 60_000); // 1 分鐘後：不記
    t.app.history.record('d1', 'x', { v: 5 }, now - 10 * 60_000); // 10 分鐘後：記
    expect((await history('x', 'v', 1)).length).toBe(2);
    t.app.history.record('d1', 'old', { v: 1 }, now - 40 * 24 * 3600_000);
    t.app.history.prune();
    expect(await history('old', 'v', 720)).toEqual([]);
  });

  it('不是數字或開關的欄位不記；不存在的裝置回 404；刪除裝置時歷史一併刪除', async () => {
    t.app.history.record('d1', 'x', { text: 'hello', nested: { a: 1 }, n: Number.NaN }, Date.now());
    expect(await history('x', 'text')).toEqual([]);
    expect((await t.api('GET', '/api/devices/nope/components/x/history?field=v')).status).toBe(404);
    expect((await t.api('GET', '/api/devices/d1/components/x/history')).status).toBe(400);
    await sim('room', { temperature: 20 });
    await waitFor(async () => (await history('room', 'temperature')).length > 0, '有資料');
    await t.api('DELETE', '/api/devices/d1');
    await t.api('POST', '/api/devices', { name: '新的', boardId: BOARD, id: 'd1' });
    expect(await history('room', 'temperature')).toEqual([]);
  });
});
