import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPONENTS,
  VIRTUAL_TYPES,
  VirtualDevice,
  acceptsVirtualInput,
  deviceMayPublish,
  getBoard,
  getComponentDef,
  isValidEvent,
  isValidState,
  parseEventMessage,
  parseHello,
  parseTopic,
  validateDeviceConfig,
  type DeviceConfig,
} from '../src/index.js';

interface Sent {
  topic: string;
  payload: string;
  retain: boolean;
}

const board = getBoard('esp32-devkitc-38')!;
function configOf(version: number, components: unknown[]): DeviceConfig {
  const r = validateDeviceConfig(components, board);
  if (!r.components) throw new Error(JSON.stringify(r.issues));
  return { version, components: r.components };
}

const FULL = [
  { id: 'lamp', type: 'relay', pins: { signal: 26 } },
  { id: 'door', type: 'switch', pins: { signal: 27 } },
  { id: 'room', type: 'dht22', pins: { data: 4 } },
  { id: 'soil', type: 'analog', pins: { signal: 34 } },
  { id: 'bell', type: 'buzzer', pins: { signal: 25 } },
];

let sent: Sent[];
let device: VirtualDevice;
const cmd = (componentId: string, name: string, args: object = {}) =>
  device.handleMessage(`iot/v1/cmd/${componentId}`, JSON.stringify({ id: 'c', name, args }));
const lastState = (componentId: string) => {
  const m = sent.filter((s) => s.topic === `iot/v1/state/${componentId}`).at(-1);
  return m ? JSON.parse(m.payload) : undefined;
};
const eventsOf = (componentId: string) =>
  sent.filter((s) => s.topic === `iot/v1/event/${componentId}`).map((s) => JSON.parse(s.payload));

beforeEach(() => {
  vi.useRealTimers();
  sent = [];
  device = new VirtualDevice({
    deviceId: 'v1',
    chip: board.chip,
    publish: (topic, payload, { retain }) => sent.push({ topic, payload, retain }),
  });
});

describe('合約涵蓋', () => {
  it('合約裡的每種元件都有虛擬行為', () => {
    expect([...VIRTUAL_TYPES].sort()).toEqual(COMPONENTS.map((c) => c.type).sort());
  });

  it('感測器可模擬輸入，致動器不行', () => {
    for (const c of COMPONENTS) expect(acceptsVirtualInput(c.type), c.type).toBe(c.category === 'sensor');
  });
});

describe('啟動', () => {
  it('依序發布 上線、各元件初始狀態、報到；全部符合合約', () => {
    device.start(configOf(3, FULL));
    expect(sent[0]).toEqual({ topic: 'iot/v1/status', payload: 'online', retain: true });
    expect(sent.at(-1)!.topic).toBe('iot/v1/hello');
    const hello = parseHello(JSON.parse(sent.at(-1)!.payload))!;
    expect(hello).toMatchObject({ firmware: 'virtual', chip: 'esp32', configVersion: 3 });
    expect(hello.components.sort()).toEqual(['analog', 'buzzer', 'dht22', 'relay', 'switch']);

    for (const c of FULL) {
      expect(isValidState(getComponentDef(c.type)!, lastState(c.id)), c.id).toBe(true);
    }
    // 虛擬板發出的每一則訊息，都是實體板被允許發布的主題。
    for (const m of sent) expect(deviceMayPublish('v1', m.topic), m.topic).toBe(true);
    for (const m of sent.filter((s) => parseTopic(s.topic)?.name === 'state')) expect(m.retain).toBe(true);
  });

  it('可沿用上次的狀態；不合格的舊狀態改用初始值', () => {
    device.start(configOf(1, FULL), { lamp: { on: true }, room: { temperature: 'hot' }, ghost: { on: true } });
    expect(lastState('lamp')).toEqual({ on: true });
    expect(lastState('room')).toEqual({ temperature: 25, humidity: 60 });
    expect(device.snapshot()).not.toHaveProperty('ghost');
  });

  it('尚未啟動或已停止時不理會任何訊息', () => {
    cmd('lamp', 'set', { on: true });
    expect(sent).toEqual([]);
    device.start(configOf(1, FULL));
    device.stop();
    expect(sent.at(-1)).toEqual({ topic: 'iot/v1/status', payload: 'offline', retain: true });
    const n = sent.length;
    cmd('lamp', 'set', { on: true });
    expect(sent).toHaveLength(n);
  });
});

describe('指令', () => {
  beforeEach(() => device.start(configOf(1, FULL)));

  it('繼電器：開、關、切換', () => {
    cmd('lamp', 'set', { on: true });
    expect(lastState('lamp')).toEqual({ on: true });
    cmd('lamp', 'toggle');
    expect(lastState('lamp')).toEqual({ on: false });
    cmd('lamp', 'toggle');
    expect(lastState('lamp')).toEqual({ on: true });
    cmd('lamp', 'set', { on: false });
    expect(lastState('lamp')).toEqual({ on: false });
  });

  it('蜂鳴器：響指定時間後自動停；可提前停止；連續響以最後一次為準', () => {
    vi.useFakeTimers();
    cmd('bell', 'beep', { durationMs: 500 });
    expect(lastState('bell')).toEqual({ on: true });
    vi.advanceTimersByTime(499);
    expect(lastState('bell')).toEqual({ on: true });
    vi.advanceTimersByTime(1);
    expect(lastState('bell')).toEqual({ on: false });

    cmd('bell', 'beep', { durationMs: 500 });
    cmd('bell', 'stop');
    expect(lastState('bell')).toEqual({ on: false });
    const afterStop = sent.length;
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(afterStop);

    cmd('bell', 'beep', { durationMs: 300 });
    vi.advanceTimersByTime(200);
    cmd('bell', 'beep', { durationMs: 300 });
    vi.advanceTimersByTime(200);
    expect(lastState('bell')).toEqual({ on: true });
    vi.advanceTimersByTime(100);
    expect(lastState('bell')).toEqual({ on: false });
  });

  it('不合約的指令、不存在的元件、別台裝置的訊息、壞掉的 JSON 一律忽略', () => {
    const n = sent.length;
    cmd('lamp', 'explode');
    cmd('lamp', 'set', { on: 'yes' });
    cmd('ghost', 'set', { on: true });
    cmd('room', 'set', { on: true });
    device.handleMessage('iot/other/cmd/lamp', JSON.stringify({ id: 'c', name: 'set', args: { on: true } }));
    device.handleMessage('iot/v1/cmd/lamp', 'not json');
    device.handleMessage('iot/v1/cmd/lamp', JSON.stringify({ name: 'set' }));
    device.handleMessage('nonsense', '{}');
    expect(sent).toHaveLength(n);
  });
});

describe('模擬輸入', () => {
  beforeEach(() => device.start(configOf(1, FULL)));

  it('開關：改變時回報狀態並發出事件；沒變就不發事件', () => {
    expect(device.setInput('door', { on: true })).toBeUndefined();
    expect(lastState('door')).toEqual({ on: true });
    expect(eventsOf('door')).toEqual([{ name: 'changed', payload: { on: true } }]);
    const ev = parseEventMessage(eventsOf('door')[0])!;
    expect(isValidEvent(getComponentDef('switch')!, ev.name, ev.payload)).toBe(true);
    device.setInput('door', { on: true });
    expect(eventsOf('door')).toHaveLength(1);
    device.setInput('door', { on: false });
    expect(eventsOf('door')).toHaveLength(2);
  });

  it('溫溼度：可只改其中一項', () => {
    device.setInput('room', { temperature: 31.5 });
    expect(lastState('room')).toEqual({ temperature: 31.5, humidity: 60 });
    device.setInput('room', { humidity: 80 });
    expect(lastState('room')).toEqual({ temperature: 31.5, humidity: 80 });
  });

  it('類比：給比例或原始值，另一個自動換算', () => {
    device.setInput('soil', { ratio: 1 });
    expect(lastState('soil')).toEqual({ raw: 4095, ratio: 1 });
    device.setInput('soil', { ratio: 0 });
    expect(lastState('soil')).toEqual({ raw: 0, ratio: 0 });
    device.setInput('soil', { raw: 1024 });
    expect(lastState('soil')).toEqual({ raw: 1024, ratio: 0.2501 });
    // 比例一律由原始值換算，和實體板一致。
    device.setInput('soil', { ratio: 0.25 });
    expect(lastState('soil')).toEqual({ raw: 1024, ratio: 0.2501 });
  });

  it('超出範圍、格式不對、致動器、不存在的元件都回傳白話錯誤，且不改狀態', () => {
    const n = sent.length;
    expect(device.setInput('room', { temperature: 500 })).toContain('合理範圍');
    expect(device.setInput('soil', { ratio: 2 })).toContain('合理範圍');
    expect(device.setInput('soil', {})).toContain('比例');
    expect(device.setInput('door', { on: 'yes' })).toContain('開');
    expect(device.setInput('lamp', { on: true })).toContain('不能模擬輸入');
    expect(device.setInput('ghost', { on: true })).toContain('沒有');
    expect(sent).toHaveLength(n);
  });
});

describe('收到新設定', () => {
  it('保留仍存在元件的狀態，新增的用初始值，移除的消失', () => {
    device.start(configOf(1, FULL.slice(0, 2)));
    cmd('lamp', 'set', { on: true });
    const next = configOf(2, [FULL[0], FULL[2]]);
    device.handleMessage('iot/v1/config', JSON.stringify(next));
    expect(device.snapshot()).toEqual({ lamp: { on: true }, room: { temperature: 25, humidity: 60 } });
    expect(device.setInput('door', { on: true })).toContain('沒有');
  });

  it('同一個代號換了元件類型時，不沿用舊狀態', () => {
    device.start(configOf(1, [{ id: 'x', type: 'relay', pins: { signal: 26 } }]));
    cmd('x', 'set', { on: true });
    device.handleMessage('iot/v1/config', JSON.stringify(configOf(2, [{ id: 'x', type: 'dht22', pins: { data: 4 } }])));
    expect(device.snapshot()).toEqual({ x: { temperature: 25, humidity: 60 } });
  });

  it('重複收到同一版設定不會重設狀態；格式錯誤的設定被忽略', () => {
    device.start(configOf(5, FULL));
    cmd('lamp', 'set', { on: true });
    const n = sent.length;
    device.handleMessage('iot/v1/config', JSON.stringify(configOf(5, [])));
    device.handleMessage('iot/v1/config', JSON.stringify({ components: [] }));
    expect(sent).toHaveLength(n);
    expect(device.snapshot().lamp).toEqual({ on: true });
  });

  it('版本號變小的設定也會套用（平台資料重建後版本從頭算）', () => {
    device.start(configOf(5, FULL));
    device.handleMessage('iot/v1/config', JSON.stringify(configOf(2, FULL.slice(0, 1))));
    expect(Object.keys(device.snapshot())).toEqual(['lamp']);
  });

  it('換設定時取消進行中的計時', () => {
    vi.useFakeTimers();
    device.start(configOf(1, FULL));
    cmd('bell', 'beep', { durationMs: 500 });
    device.handleMessage('iot/v1/config', JSON.stringify(configOf(2, FULL)));
    // 正在響的蜂鳴器不沿用「響」的狀態，否則計時取消後會永遠停在響。
    expect(device.snapshot().bell).toEqual({ on: false });
    const n = sent.length;
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(n);
  });

  it('重新啟動時，蜂鳴器不沿用上次「正在響」的狀態', () => {
    device.start(configOf(1, FULL), { bell: { on: true }, lamp: { on: true } });
    expect(device.snapshot().bell).toEqual({ on: false });
    expect(device.snapshot().lamp).toEqual({ on: true });
  });
});
