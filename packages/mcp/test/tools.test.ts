// 擴充套件的工具，對著真正的 IOT Manager 伺服器（走 HTTP 與連線權杖）整個跑一遍。
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/src/app.js';
import { createClient, normalizeBaseUrl } from '../src/client.js';
import { createMcpServer } from '../src/tools.js';

let app: Awaited<ReturnType<typeof buildApp>>;
let client: Client;
let cookie: string;
let baseUrl: string;
let token: string;

async function connect(url: string, bearer: string | undefined): Promise<Client> {
  const server = createMcpServer(createClient(url, bearer), 'test');
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), c.connect(b)]);
  return c;
}

/** 呼叫工具；回傳文字與是否為錯誤。 */
async function call(name: string, args: Record<string, unknown> = {}, c = client) {
  const result = await c.callTool({ name, arguments: args });
  return { text: (result.content as { text: string }[]).map((x) => x.text).join('\n'), isError: result.isError === true };
}
const ok = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name} 失敗：${r.text}`);
  return r.text;
};
const web = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
  const res = await app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
  return res.body ? res.json() : undefined;
};
const idFrom = (text: string, kind: 'deviceId' | 'componentId' | 'ruleId') => new RegExp(`${kind}(?: 是|：) ?\`([^\`]+)\``).exec(text)![1]!;

beforeEach(async () => {
  app = await buildApp({ timeZone: 'Asia/Taipei' });
  baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'correct-horse-battery' } });
  cookie = String(setup.headers['set-cookie']).split(';')[0]!;
  token = (await web('POST', '/api/tokens', { name: 'Claude 桌面版' })).token;
  client = await connect(baseUrl, token);
});
afterEach(async () => {
  await client.close();
  await app.close();
});

describe('工具清單', () => {
  it('每個工具都有說明；不提供刪除裝置、搬到實體板、更新韌體、管理權杖', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      'add_component', 'create_rule', 'create_virtual_device', 'delete_rule', 'diagnose', 'get_device', 'get_guide', 'get_history',
      'get_setup', 'get_wiring_guide', 'remove_component', 'rename_component', 'run_rule', 'send_command', 'simulate_input', 'update_rule',
    ]);
    for (const t of tools) expect(t.description!.length, t.name).toBeGreaterThan(10);
    for (const forbidden of ['delete_device', 'runtime', 'ota', 'token']) expect(names.some((n) => n.includes(forbidden)), forbidden).toBe(false);
  });
});

describe('從零到一條會動的規則', () => {
  it('照使用者的描述：建板子、接元件、看接線、建規則、測試', async () => {
    expect(await ok('get_guide')).toContain('# IOT Manager 說明');
    expect(await ok('get_setup')).toContain('還沒有任何裝置');
    expect(await ok('diagnose')).toContain('連線權杖有效');

    // 建一塊虛擬板。
    const created = await ok('create_virtual_device', { name: '陽台', boardId: 'esp32-devkitc-38' });
    const deviceId = idFrom(created, 'deviceId');

    // 接元件：不指定腳位，由系統挑沒問題的腳。
    const pump = await ok('add_component', { deviceId, type: 'relay', name: '水泵' });
    expect(pump).toContain('已在「陽台」接上繼電器「水泵」');
    expect(pump).toContain('由系統自動挑選');
    expect(pump).toContain('虛擬板');
    const pumpId = idFrom(pump, 'componentId');
    expect(pumpId).toBe('relay1');
    const soil = await ok('add_component', { deviceId, type: 'analog', name: '土壤', componentId: 'soil' });
    expect(idFrom(soil, 'componentId')).toBe('soil');

    // 自動挑的腳：通過完整檢查、沒有任何提醒，且兩個元件不同腳。
    const device = (await web('GET', `/api/devices/${deviceId}`)).device;
    expect(device.labels).toEqual({ relay1: '水泵', soil: '土壤' });
    const pins = device.config.components.map((c: { pins: Record<string, number> }) => Object.values(c.pins)[0]);
    expect(new Set(pins).size).toBe(2);
    expect(await ok('get_device', { deviceId })).not.toContain('接線提醒');
    expect(await ok('get_device', { deviceId })).toContain('`relay1`「水泵」：繼電器，接在標示「');

    // 接線步驟。
    const guide = await ok('get_wiring_guide', { deviceId });
    expect(guide).toContain('接線前先把板子的 USB 線拔掉');
    expect(guide).toContain('把「水泵」上標示 VCC 的腳，接到板子上標示「5V」的腳');
    expect(guide).toContain('把「土壤」上標示 VCC 的腳，接到板子上標示「3V3」的腳');
    expect(guide).toContain('> 注意：');

    // 建規則。
    const rule = {
      name: '土太乾就澆水',
      trigger: { type: 'state', deviceId, componentId: 'soil', field: 'ratio', op: 'lt', value: 0.3 },
      actions: [
        { type: 'command', deviceId, componentId: pumpId, name: 'set', args: { on: true } },
        { type: 'delay', seconds: 0.2 },
        { type: 'command', deviceId, componentId: pumpId, name: 'set', args: { on: false } },
        { type: 'notify', message: '已經澆水' },
      ],
    };
    const made = await ok('create_rule', { rule });
    expect(made).toContain('它會這樣運作：當「陽台」的「土壤」的比例（0 到 1）變得低於 0.3：打開「陽台」的「水泵」 → 等 0.2 秒 → 關閉「陽台」的「水泵」 → 通知「已經澆水」');
    const ruleId = idFrom(made, 'ruleId');

    // 用模擬輸入觸發規則，看水泵開了又關。
    expect(await ok('simulate_input', { deviceId, componentId: 'soil', values: { ratio: 0.1 } })).toContain('"ratio":0.1');
    await expect.poll(async () => (await web('GET', '/api/notifications')).notifications.length, { timeout: 3000 }).toBe(1);
    expect((await web('GET', `/api/devices/${deviceId}`)).device.states.relay1.state).toEqual({ on: false });

    // 手動測試、停用、刪除。
    expect(await ok('run_rule', { ruleId })).toBe('執行成功。');
    const disabled = await ok('update_rule', { ruleId, rule: { ...rule, enabled: false } });
    expect(disabled).toContain('目前是停用的');
    expect(await ok('get_setup')).toContain('**土太乾就澆水**（已停用）');
    expect(await ok('delete_rule', { ruleId })).toContain('已刪除');
    expect((await web('GET', '/api/rules')).rules).toEqual([]);
  });
});

describe('操作與查詢', () => {
  let deviceId: string;
  beforeEach(async () => {
    deviceId = idFrom(await ok('create_virtual_device', { name: '客廳', boardId: 'esp32-devkitc-38' }), 'deviceId');
    await ok('add_component', { deviceId, type: 'relay', componentId: 'lamp' });
    await ok('add_component', { deviceId, type: 'dht22', componentId: 'room' });
  });

  it('下指令後回報新的狀態', async () => {
    expect(await ok('send_command', { deviceId, componentId: 'lamp', name: 'set', args: { on: true } })).toContain('{"on":true}');
    expect(await ok('send_command', { deviceId, componentId: 'lamp', name: 'toggle' })).toContain('{"on":false}');
  });

  it('改名、移除元件', async () => {
    expect(await ok('rename_component', { deviceId, componentId: 'lamp', name: '客廳的燈' })).toContain('「客廳的燈」');
    expect(await ok('get_setup')).toContain('`lamp`「客廳的燈」');
    expect(await ok('remove_component', { deviceId, componentId: 'room' })).toContain('已從「客廳」移除');
    expect((await web('GET', `/api/devices/${deviceId}`)).device.config.components).toHaveLength(1);
    // 改名不會動到其他元件的名稱與設定。
    expect((await web('GET', `/api/devices/${deviceId}`)).device.labels).toEqual({ lamp: '客廳的燈' });
  });

  it('歷史：給摘要與少量取樣', async () => {
    await ok('simulate_input', { deviceId, componentId: 'room', values: { temperature: 20 } });
    await ok('simulate_input', { deviceId, componentId: 'room', values: { temperature: 30 } });
    const history = await ok('get_history', { deviceId, componentId: 'room', field: 'temperature', hours: 1 });
    expect(history).toContain('最小 20、最大 30');
    expect(history).toContain('最新 30');
    expect(await ok('get_history', { deviceId, componentId: 'room', field: 'nope' })).toContain('沒有');
  });

  it('指定腳位時照指定的接；有提醒時一併轉告', async () => {
    const r = await ok('add_component', { deviceId, type: 'relay', componentId: 'fan', pins: { signal: 12 } });
    expect(r).toContain('標示「12」的腳');
    expect(r).not.toContain('由系統自動挑選');
    expect(r).toContain('接線提醒');
    expect(r).toContain('開機');
  });
});

describe('被擋下時把原因講清楚', () => {
  let deviceId: string;
  beforeEach(async () => {
    deviceId = idFrom(await ok('create_virtual_device', { name: '客廳', boardId: 'esp32-devkitc-38' }), 'deviceId');
    await ok('add_component', { deviceId, type: 'relay', componentId: 'lamp' });
  });

  it('接線、指令、規則的錯誤都帶著平台的白話說明', async () => {
    const badPin = await call('add_component', { deviceId, type: 'relay', componentId: 'x', pins: { signal: 34 } });
    expect(badPin.isError).toBe(true);
    expect(badPin.text).toContain('只能讀取訊號');

    expect((await call('add_component', { deviceId, type: 'laser' })).text).toContain('可用的類型');
    expect((await call('add_component', { deviceId, type: 'relay', componentId: 'lamp' })).text).toContain('重複');
    expect((await call('send_command', { deviceId, componentId: 'lamp', name: 'explode' })).text).toContain('沒有「explode」這個指令');
    expect((await call('simulate_input', { deviceId, componentId: 'lamp', values: { on: true } })).text).toContain('不能模擬輸入');
    expect((await call('get_device', { deviceId: 'nope' })).text).toContain('找不到裝置');
    expect((await call('remove_component', { deviceId, componentId: 'ghost' })).text).toContain('沒有元件「ghost」');
    expect((await call('create_virtual_device', { name: 'x', boardId: 'nope' })).text).toContain('沒有「nope」這種板子');

    const badRule = await call('create_rule', { rule: { name: '壞的', trigger: { type: 'state', deviceId, componentId: 'ghost', field: 'on', op: 'eq', value: true }, actions: [] } });
    expect(badRule.isError).toBe(true);
    expect(badRule.text).toContain('沒有元件「ghost」');
    expect(badRule.text).toContain('請至少加入一個要執行的動作');
    expect((await web('GET', '/api/rules')).rules).toEqual([]);
  });

  it('板子上沒有空腳時說明，而不是亂接', async () => {
    const mini = idFrom(await ok('create_virtual_device', { name: '小板', boardId: 'esp32-c3-supermini' }), 'deviceId');
    let added = 0;
    for (let i = 0; i < 20; i++) {
      const r = await call('add_component', { deviceId: mini, type: 'analog' });
      if (r.isError) {
        expect(r.text).toContain('已經沒有適合');
        break;
      }
      added++;
    }
    // C3 SuperMini 只有 0–4 能讀類比，其中 2 是開機設定腳（會有提醒，不算「完全沒問題」）。
    expect(added).toBe(4);
    const device = (await web('GET', `/api/devices/${mini}`)).device;
    expect(device.config.components).toHaveLength(4);
  });

  it('實體板：接元件時提醒要實際接線；不能模擬', async () => {
    await web('POST', `/api/devices/${deviceId}/runtime`, { runtime: 'real', host: '192.168.1.10' });
    const r = await ok('add_component', { deviceId, type: 'buzzer' });
    expect(r).toContain('這是實體板');
    expect((await call('simulate_input', { deviceId, componentId: 'lamp', values: { on: true } })).text).toContain('實體板');
    expect((await call('send_command', { deviceId, componentId: 'lamp', name: 'toggle' })).text).toContain('不在線上');
    expect(await ok('get_device', { deviceId })).toContain('實體板（指令會讓真的東西動作）；離線');
  });
});

describe('連線問題', () => {
  it('沒設定權杖、權杖被作廢、伺服器沒開：都告訴使用者該怎麼做', async () => {
    const noToken = await connect(baseUrl, undefined);
    expect((await call('diagnose', {}, noToken)).text).toContain('產生連線權杖');
    await noToken.close();

    const id = (await web('GET', '/api/tokens')).tokens[0].id;
    await web('DELETE', `/api/tokens/${id}`);
    const revoked = await call('get_setup');
    expect(revoked.isError).toBe(true);
    expect(revoked.text).toContain('連線權杖無效或已被作廢');

    const offline = await connect('http://127.0.0.1:9', token);
    const r = await call('diagnose', {}, offline);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('連不上 IOT Manager（http://127.0.0.1:9）');
    expect(r.text).toContain('docker compose up -d');
    await offline.close();
  });

  it('網站位址的各種寫法', () => {
    expect(normalizeBaseUrl(undefined)).toBe('http://localhost:3000');
    expect(normalizeBaseUrl('  ')).toBe('http://localhost:3000');
    expect(normalizeBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(normalizeBaseUrl('192.168.1.10:3000')).toBe('http://192.168.1.10:3000');
    expect(normalizeBaseUrl('https://iot.example.ts.net//')).toBe('https://iot.example.ts.net');
  });
});
