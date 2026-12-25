import { describe, expect, it } from 'vitest';
import {
  BOARDS,
  COMPONENTS,
  getBoard,
  getComponentDef,
  isValidCommandMessage,
  isValidConfigMessage,
  isValidEvent,
  isValidState,
  parseEventMessage,
  parseHello,
  validateCommand,
  validateDeviceConfig,
  type Issue,
} from '../src/index.js';

const esp32 = getBoard('esp32-devkitc-38')!;
const errors = (issues: Issue[]) => issues.filter((i) => i.severity === 'error');
const codes = (issues: Issue[]) => issues.map((i) => i.code);

describe('validateDeviceConfig', () => {
  it('接受合理的設定並補上選項預設值', () => {
    const r = validateDeviceConfig(
      [
        { id: 'lamp', type: 'relay', pins: { signal: 26 } },
        { id: 'room', type: 'dht22', pins: { data: 4 }, options: { intervalSec: 120 } },
        { id: 'door', type: 'switch', pins: { signal: 27 } },
        { id: 'soil', type: 'analog', pins: { signal: 34 } },
        { id: 'bell', type: 'buzzer', pins: { signal: 25 } },
      ],
      esp32,
    );
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.components).toHaveLength(5);
    expect(r.components![0]).toEqual({ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } });
    expect(r.components![1]!.options).toEqual({ intervalSec: 120 });
    expect(r.components![2]!.options).toEqual({ pullup: true, inverted: true, debounceMs: 50 });
  });

  it('空清單是合法的', () => {
    expect(validateDeviceConfig([], esp32)).toEqual({ ok: true, issues: [], components: [] });
  });

  it('不會修改傳入的物件', () => {
    const input = [{ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: {} }];
    validateDeviceConfig(input, esp32);
    expect(input[0]!.options).toEqual({});
  });

  it('繼電器接在只能輸入的腳 → 錯誤，且訊息用白話說明', () => {
    const r = validateDeviceConfig([{ id: 'lamp', type: 'relay', pins: { signal: 34 } }], esp32);
    expect(r.ok).toBe(false);
    expect(codes(r.issues)).toEqual(['pin_capability']);
    expect(r.issues[0]!.message).toContain('標示「34」的腳');
    expect(r.issues[0]!.message).toContain('只能讀取訊號');
    expect(r.components).toBeUndefined();
  });

  it('類比感測器接在 ADC2 的腳 → 錯誤並說明與 WiFi 衝突', () => {
    const r = validateDeviceConfig([{ id: 'soil', type: 'analog', pins: { signal: 25 } }], esp32);
    expect(codes(errors(r.issues))).toEqual(['pin_capability']);
    expect(r.issues[0]!.message).toContain('WiFi');
  });

  it('接在快閃記憶體的腳 → 錯誤', () => {
    const r = validateDeviceConfig([{ id: 'lamp', type: 'relay', pins: { signal: 6 } }], esp32);
    expect(r.ok).toBe(false);
    expect(r.issues[0]!.message).toContain('快閃記憶體');
  });

  it('開關用內建上拉但腳位沒有上拉 → 錯誤；關掉上拉就可以', () => {
    const bad = validateDeviceConfig([{ id: 'door', type: 'switch', pins: { signal: 35 } }], esp32);
    expect(codes(errors(bad.issues))).toEqual(['pin_capability']);
    expect(bad.issues[0]!.message).toContain('上拉');
    const good = validateDeviceConfig(
      [{ id: 'pir', type: 'switch', pins: { signal: 35 }, options: { pullup: false, inverted: false } }],
      esp32,
    );
    expect(good.ok).toBe(true);
    expect(good.issues).toEqual([]);
  });

  it('開機設定腳 → 警告但不擋，並附上該腳的備註', () => {
    const r = validateDeviceConfig([{ id: 'lamp', type: 'relay', pins: { signal: 12 } }], esp32);
    expect(r.ok).toBe(true);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ severity: 'warning', code: 'pin_flag', gpio: 12, componentId: 'lamp' });
    expect(r.issues[0]!.message).toContain('開機時這支腳必須是低電位');
  });

  it('序列埠腳 → 警告', () => {
    const r = validateDeviceConfig([{ id: 'lamp', type: 'relay', pins: { signal: 1 } }], esp32);
    expect(r.ok).toBe(true);
    expect(r.issues.map((i) => i.severity)).toEqual(['warning']);
  });

  it('兩個元件用同一支腳 → 錯誤，指出是誰先用的', () => {
    const r = validateDeviceConfig(
      [
        { id: 'lamp', type: 'relay', pins: { signal: 26 } },
        { id: 'fan', type: 'relay', pins: { signal: 26 } },
      ],
      esp32,
    );
    expect(codes(errors(r.issues))).toEqual(['pin_conflict']);
    expect(r.issues[0]).toMatchObject({ componentId: 'fan', gpio: 26 });
    expect(r.issues[0]!.message).toContain('「lamp」');
  });

  it('各種格式錯誤', () => {
    const cases: [unknown, string][] = [
      ['x', 'invalid_shape'],
      [[null], 'invalid_shape'],
      [[{ id: 'a b', type: 'relay', pins: { signal: 26 } }], 'invalid_id'],
      [[{ id: 'a', type: 'laser', pins: {} }], 'unknown_type'],
      [[{ id: 'a', type: 'relay', pins: {} }], 'missing_pin'],
      [[{ id: 'a', type: 'relay' }], 'invalid_shape'],
      [[{ id: 'a', type: 'relay', pins: { signal: 26, extra: 27 } }], 'unknown_role'],
      [[{ id: 'a', type: 'relay', pins: { signal: 99 } }], 'unknown_pin'],
      [[{ id: 'a', type: 'relay', pins: { signal: 2.5 } }], 'invalid_shape'],
      [[{ id: 'a', type: 'relay', pins: { signal: 26 }, options: { activeLow: 'yes' } }], 'invalid_options'],
      [[{ id: 'a', type: 'relay', pins: { signal: 26 }, options: { nope: 1 } }], 'invalid_options'],
      [[{ id: 'a', type: 'dht22', pins: { data: 4 }, options: { intervalSec: 1 } }], 'invalid_options'],
      [
        [
          { id: 'a', type: 'relay', pins: { signal: 26 } },
          { id: 'a', type: 'relay', pins: { signal: 27 } },
        ],
        'duplicate_id',
      ],
    ];
    for (const [input, code] of cases) {
      const r = validateDeviceConfig(input, esp32);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      expect(codes(r.issues), JSON.stringify(input)).toContain(code);
    }
  });

  it('超過元件數量上限', () => {
    const many = Array.from({ length: 33 }, (_, i) => ({ id: `c${i}`, type: 'relay', pins: { signal: 26 } }));
    expect(validateDeviceConfig(many, esp32).ok).toBe(false);
  });

  it('每種板子上，每種元件都至少找得到一支完全沒問題的腳', () => {
    for (const board of BOARDS) {
      for (const def of COMPONENTS) {
        const usable = board.pins.some((p) => {
          if (p.kind !== 'gpio') return false;
          const role = def.pins[0]!;
          const r = validateDeviceConfig([{ id: 'x', type: def.type, pins: { [role.role]: p.gpio } }], board);
          return r.ok && r.issues.length === 0;
        });
        expect(usable, `${board.id} / ${def.type}`).toBe(true);
      }
    }
  });

  it('同一份設定在不同板子上結果不同（S3 的 GPIO 26 不存在）', () => {
    const cfg = [{ id: 'lamp', type: 'relay', pins: { signal: 26 } }];
    expect(validateDeviceConfig(cfg, esp32).ok).toBe(true);
    const r = validateDeviceConfig(cfg, getBoard('esp32-s3-devkitc-1')!);
    expect(codes(r.issues)).toEqual(['unknown_pin']);
    expect(r.issues[0]!.message).toContain('ESP32-S3-DevKitC-1');
  });
});

describe('指令、狀態、事件', () => {
  const relay = getComponentDef('relay')!;
  const buzzer = getComponentDef('buzzer')!;
  const sw = getComponentDef('switch')!;
  const dht = getComponentDef('dht22')!;

  it('validateCommand', () => {
    expect(validateCommand(relay, 'set', { on: true })).toBeUndefined();
    expect(validateCommand(relay, 'toggle', {})).toBeUndefined();
    expect(validateCommand(relay, 'set', {})).toContain('參數不正確');
    expect(validateCommand(relay, 'set', { on: 'yes' })).toContain('參數不正確');
    expect(validateCommand(relay, 'explode', {})).toContain('set、toggle');
    expect(validateCommand(relay, 'constructor', {})).toContain('沒有');
    expect(validateCommand(buzzer, 'beep', { durationMs: 200, frequency: 2000 })).toBeUndefined();
    expect(validateCommand(buzzer, 'beep', { durationMs: 99999 })).toContain('參數不正確');
    expect(validateCommand(dht, 'set', {})).toContain('不接受任何指令');
  });

  it('isValidState', () => {
    expect(isValidState(relay, { on: false })).toBe(true);
    expect(isValidState(relay, { on: 1 })).toBe(false);
    expect(isValidState(relay, { on: true, extra: 1 })).toBe(false);
    expect(isValidState(dht, { temperature: 23.5, humidity: 61 })).toBe(true);
    expect(isValidState(dht, { temperature: 23.5 })).toBe(false);
    expect(isValidState(dht, { temperature: 500, humidity: 61 })).toBe(false);
  });

  it('isValidEvent', () => {
    expect(isValidEvent(sw, 'changed', { on: true })).toBe(true);
    expect(isValidEvent(sw, 'changed', {})).toBe(false);
    expect(isValidEvent(sw, 'nope', { on: true })).toBe(false);
    expect(isValidEvent(relay, 'changed', { on: true })).toBe(false);
  });
});

describe('訊息內容', () => {
  it('hello', () => {
    const hello = { contractVersion: 1, firmware: '0.1.0', chip: 'esp32', mac: 'AA:BB:CC:00:11:22', components: ['relay'] };
    expect(parseHello(hello)).toEqual(hello);
    expect(parseHello({ ...hello, mac: 'nope' })).toBeUndefined();
    expect(parseHello({ firmware: '0.1.0' })).toBeUndefined();
    expect(parseHello('x')).toBeUndefined();
  });

  it('event', () => {
    expect(parseEventMessage({ name: 'changed', payload: { on: true } })).toBeDefined();
    expect(parseEventMessage({ name: 'changed' })).toBeUndefined();
  });

  it('config 與 cmd', () => {
    expect(isValidConfigMessage({ version: 1, components: [{ id: 'a', type: 'relay', pins: { signal: 26 }, options: {} }] })).toBe(true);
    expect(isValidConfigMessage({ components: [] })).toBe(false);
    expect(isValidCommandMessage({ id: 'c1', name: 'set', args: { on: true } })).toBe(true);
    expect(isValidCommandMessage({ name: 'set' })).toBe(false);
  });
});
