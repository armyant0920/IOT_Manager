import { describe, expect, it } from 'vitest';
import {
  compare,
  describeRule,
  devicesUsedBy,
  getComponentDef,
  inTimeRange,
  localClock,
  stateFields,
  testState,
  validateRule,
  type RuleDefinition,
  type RuleDevice,
} from '../src/index.js';

const DEVICES: RuleDevice[] = [
  {
    id: 'balcony',
    name: '陽台',
    labels: { pump: '水泵', soil: '土壤' },
    config: {
      components: [
        { id: 'pump', type: 'relay' },
        { id: 'soil', type: 'analog' },
        { id: 'door', type: 'switch' },
        { id: 'room', type: 'dht22' },
        { id: 'bell', type: 'buzzer' },
      ],
    },
  },
  { id: 'living', name: '客廳', config: { components: [{ id: 'lamp', type: 'relay' }] } },
];

const WATERING = {
  name: '自動澆水',
  trigger: { type: 'state', deviceId: 'balcony', componentId: 'soil', field: 'ratio', op: 'lt', value: 0.3 },
  conditions: [{ type: 'time_between', from: '06:00', to: '20:00' }],
  actions: [
    { type: 'command', deviceId: 'balcony', componentId: 'pump', name: 'set', args: { on: true } },
    { type: 'delay', seconds: 10 },
    { type: 'command', deviceId: 'balcony', componentId: 'pump', name: 'set', args: { on: false } },
    { type: 'notify', message: '已經幫陽台澆水' },
  ],
  cooldownSec: 600,
};

const ok = (input: unknown): RuleDefinition => {
  const r = validateRule(input, DEVICES);
  if (!r.ok) throw new Error(r.issues.join(' / '));
  return r.rule;
};
const issuesOf = (input: unknown): string => {
  const r = validateRule(input, DEVICES);
  return r.ok ? '' : r.issues.join(' / ');
};
const withTrigger = (trigger: unknown) => ({ ...WATERING, trigger });
const withActions = (actions: unknown) => ({ ...WATERING, actions });

describe('validateRule：合格的規則', () => {
  it('接受完整的規則並補上預設值', () => {
    expect(ok(WATERING)).toEqual({ ...WATERING, enabled: true });
    const minimal = ok({ name: ' 開燈 ', trigger: { type: 'time', at: '19:00', days: [1, 1, 5, 3] }, actions: [{ type: 'command', deviceId: 'living', componentId: 'lamp', name: 'toggle' }] });
    expect(minimal).toEqual({
      name: '開燈',
      enabled: true,
      trigger: { type: 'time', at: '19:00', days: [1, 3, 5] },
      conditions: [],
      actions: [{ type: 'command', deviceId: 'living', componentId: 'lamp', name: 'toggle', args: {} }],
      cooldownSec: 0,
    });
  });

  it('三種觸發方式', () => {
    expect(ok(withTrigger({ type: 'time', at: '07:30', days: [0, 6] })).trigger.type).toBe('time');
    expect(ok(withTrigger({ type: 'state', deviceId: 'balcony', componentId: 'door', field: 'on', op: 'eq', value: true })).trigger.type).toBe('state');
    expect(ok(withTrigger({ type: 'event', deviceId: 'balcony', componentId: 'door', name: 'changed' })).trigger.type).toBe('event');
  });

  it('多餘的欄位不會被帶進結果', () => {
    const r = ok({ ...WATERING, hack: 1, trigger: { ...WATERING.trigger, extra: 'x' } });
    expect(r).not.toHaveProperty('hack');
    expect(r.trigger).not.toHaveProperty('extra');
  });
});

describe('validateRule：問題以白話說明', () => {
  it('基本欄位', () => {
    expect(issuesOf('x')).toContain('格式不正確');
    expect(issuesOf({ ...WATERING, name: '  ' })).toContain('取個名稱');
    expect(issuesOf({ ...WATERING, name: 'x'.repeat(61) })).toContain('最長 60');
    expect(issuesOf({ ...WATERING, enabled: 'yes' })).toContain('啟用');
    expect(issuesOf({ ...WATERING, cooldownSec: -1 })).toContain('冷卻時間');
    expect(issuesOf({ ...WATERING, trigger: undefined })).toContain('什麼時候觸發');
    expect(issuesOf(withTrigger({ type: 'magic' }))).toContain('不認得的觸發方式');
  });

  it('定時', () => {
    expect(issuesOf(withTrigger({ type: 'time', at: '7:30', days: [1] }))).toContain('時:分');
    expect(issuesOf(withTrigger({ type: 'time', at: '24:00', days: [1] }))).toContain('時:分');
    expect(issuesOf(withTrigger({ type: 'time', at: '07:30', days: [] }))).toContain('至少選擇一天');
    expect(issuesOf(withTrigger({ type: 'time', at: '07:30', days: [7] }))).toContain('至少選擇一天');
  });

  it('參照不存在的裝置、元件、欄位', () => {
    expect(issuesOf(withTrigger({ ...WATERING.trigger, deviceId: 'nope' }))).toContain('找不到裝置「nope」');
    expect(issuesOf(withTrigger({ ...WATERING.trigger, componentId: 'nope' }))).toContain('「陽台」上沒有元件「nope」');
    expect(issuesOf(withTrigger({ ...WATERING.trigger, field: 'temperature' }))).toContain('類比感測器沒有「temperature」');
    expect(issuesOf(withTrigger({ ...WATERING.trigger, op: 'approx' }))).toContain('比較方式');
  });

  it('數值與開關的比較方式要合理', () => {
    expect(issuesOf(withTrigger({ ...WATERING.trigger, value: true }))).toContain('要和一個數字比較');
    expect(issuesOf(withTrigger({ ...WATERING.trigger, value: 5 }))).toContain('永遠不會成立');
    const door = { type: 'state', deviceId: 'balcony', componentId: 'door', field: 'on' };
    expect(issuesOf(withTrigger({ ...door, op: 'eq', value: 1 }))).toContain('只有開與關');
    expect(issuesOf(withTrigger({ ...door, op: 'gt', value: true }))).toContain('不能比大小');
  });

  it('事件', () => {
    expect(issuesOf(withTrigger({ type: 'event', deviceId: 'balcony', componentId: 'door', name: 'nope' }))).toContain('可用的有：changed');
    expect(issuesOf(withTrigger({ type: 'event', deviceId: 'balcony', componentId: 'pump', name: 'changed' }))).toContain('不會發出事件');
    expect(issuesOf(withTrigger({ type: 'event', deviceId: 'balcony', componentId: 'door', name: 'constructor' }))).toContain('可用的有');
  });

  it('附加條件', () => {
    expect(issuesOf({ ...WATERING, conditions: 'x' })).toContain('附加條件的格式');
    expect(issuesOf({ ...WATERING, conditions: [{ type: 'time_between', from: '6:00', to: '20:00' }] })).toContain('第 1 個附加條件');
    expect(issuesOf({ ...WATERING, conditions: [{ type: 'weather' }] })).toContain('不認得的條件種類');
    expect(issuesOf({ ...WATERING, conditions: Array(11).fill(WATERING.conditions[0]) })).toContain('最多 10 個');
  });

  it('動作', () => {
    expect(issuesOf(withActions([]))).toContain('至少加入一個');
    expect(issuesOf(withActions(Array(21).fill(WATERING.actions[0])))).toContain('最多 20 個');
    expect(issuesOf(withActions([{ type: 'command', deviceId: 'balcony', componentId: 'pump', name: 'explode' }]))).toContain('第 1 個動作（水泵）');
    expect(issuesOf(withActions([{ type: 'command', deviceId: 'balcony', componentId: 'pump', name: 'set', args: { on: 'yes' } }]))).toContain('參數不正確');
    expect(issuesOf(withActions([{ type: 'command', deviceId: 'balcony', componentId: 'room', name: 'set', args: {} }]))).toContain('不接受任何指令');
    expect(issuesOf(withActions([{ type: 'delay', seconds: 0 }, WATERING.actions[0]]))).toContain('等待時間');
    expect(issuesOf(withActions([{ type: 'delay', seconds: 4000 }, WATERING.actions[0]]))).toContain('等待時間');
    expect(issuesOf(withActions([{ type: 'delay', seconds: 3000 }, WATERING.actions[0], { type: 'delay', seconds: 3000 }, WATERING.actions[0]]))).toContain('加起來不能超過');
    expect(issuesOf(withActions([{ type: 'notify', message: ' ' }]))).toContain('通知的內容是空的');
    expect(issuesOf(withActions([{ type: 'notify', message: 'x'.repeat(201) }]))).toContain('最長 200');
    expect(issuesOf(withActions([{ type: 'delay', seconds: 5 }]))).toContain('不會有任何效果');
    expect(issuesOf(withActions([WATERING.actions[0], { type: 'delay', seconds: 5 }]))).toContain('最後一個動作是等待');
    expect(issuesOf(withActions([{ type: 'teleport' }]))).toContain('不認得的動作種類');
  });

  it('一次列出所有問題', () => {
    const r = validateRule({ name: '', trigger: { type: 'time', at: 'x', days: [] }, actions: [] }, DEVICES);
    expect(!r.ok && r.issues.length).toBeGreaterThanOrEqual(3);
  });
});

describe('判斷', () => {
  it('compare 與 testState', () => {
    expect(compare('lt', 0.2, 0.3)).toBe(true);
    expect(compare('lt', 0.3, 0.3)).toBe(false);
    expect(compare('lte', 0.3, 0.3)).toBe(true);
    expect(compare('gt', 31, 30)).toBe(true);
    expect(compare('gte', 30, 30)).toBe(true);
    expect(compare('eq', true, true)).toBe(true);
    expect(compare('ne', true, false)).toBe(true);
    // 型別不符一律不成立，不做隱含轉換。
    expect(compare('eq', 1, true)).toBe(false);
    expect(compare('lt', '0.1', 0.3)).toBe(false);

    const test = { deviceId: 'd', componentId: 'c', field: 'ratio', op: 'lt' as const, value: 0.3 };
    expect(testState(test, { raw: 100, ratio: 0.1 })).toBe(true);
    expect(testState(test, { raw: 3000, ratio: 0.7 })).toBe(false);
    expect(testState(test, undefined)).toBeUndefined();
    expect(testState(test, { raw: 1 })).toBeUndefined();
  });

  it('inTimeRange：一般、跨午夜、全天', () => {
    expect(inTimeRange('07:00', '06:00', '20:00')).toBe(true);
    expect(inTimeRange('06:00', '06:00', '20:00')).toBe(true);
    expect(inTimeRange('20:00', '06:00', '20:00')).toBe(false);
    expect(inTimeRange('23:30', '22:00', '06:00')).toBe(true);
    expect(inTimeRange('03:00', '22:00', '06:00')).toBe(true);
    expect(inTimeRange('12:00', '22:00', '06:00')).toBe(false);
    expect(inTimeRange('12:00', '08:00', '08:00')).toBe(true);
  });

  it('localClock 依時區換算時間與星期', () => {
    const utc = new Date('2026-12-25T23:30:00Z'); // 週五
    expect(localClock(utc, 'UTC')).toEqual({ hhmm: '23:30', day: 5 });
    // 台北是 UTC+8：已經是週六早上。
    expect(localClock(utc, 'Asia/Taipei')).toEqual({ hhmm: '07:30', day: 6 });
    expect(localClock(new Date('2026-12-26T00:05:00Z'), 'UTC')).toEqual({ hhmm: '00:05', day: 6 });
  });

  it('stateFields 取自合約的元件定義', () => {
    expect(stateFields(getComponentDef('relay')!)).toEqual([{ field: 'on', title: '開關狀態', kind: 'boolean' }]);
    expect(stateFields(getComponentDef('dht22')!).map((f) => `${f.field}:${f.kind}:${f.min}..${f.max}`)).toEqual(['temperature:number:-40..80', 'humidity:number:0..100']);
    expect(stateFields(getComponentDef('analog')!).map((f) => f.title)).toEqual(['原始讀值', '比例（0 到 1）']);
  });
});

describe('describeRule', () => {
  it('寫成一句白話，使用裝置與元件的名稱', () => {
    expect(describeRule(ok(WATERING), DEVICES)).toBe(
      '當「陽台」的「土壤」的比例（0 到 1）變得低於 0.3，而且時間在 06:00 到 20:00 之間：打開「陽台」的「水泵」 → 等 10 秒 → 關閉「陽台」的「水泵」 → 通知「已經幫陽台澆水」',
    );
  });

  it('定時、事件、開關與其他指令', () => {
    const base = { name: 'x', actions: [{ type: 'command', deviceId: 'living', componentId: 'lamp', name: 'toggle' }] };
    expect(describeRule(ok({ ...base, trigger: { type: 'time', at: '19:00', days: [0, 1, 2, 3, 4, 5, 6] } }), DEVICES)).toBe('每天 19:00：切換「客廳」的「lamp」');
    expect(describeRule(ok({ ...base, trigger: { type: 'time', at: '07:00', days: [1, 2, 3, 4, 5] } }), DEVICES)).toContain('週一到週五 07:00');
    expect(describeRule(ok({ ...base, trigger: { type: 'time', at: '09:00', days: [0, 6] } }), DEVICES)).toContain('週末 09:00');
    expect(describeRule(ok({ ...base, trigger: { type: 'time', at: '09:00', days: [1, 3] } }), DEVICES)).toContain('每週一、三 09:00');
    expect(describeRule(ok({ ...base, trigger: { type: 'event', deviceId: 'balcony', componentId: 'door', name: 'changed' } }), DEVICES)).toContain('當「陽台」的「door」發生「狀態改變」');
    expect(describeRule(ok({ ...base, trigger: { type: 'state', deviceId: 'balcony', componentId: 'door', field: 'on', op: 'eq', value: true } }), DEVICES)).toContain('當「陽台」的「door」變成開');
    expect(describeRule(ok({ ...base, trigger: { type: 'state', deviceId: 'balcony', componentId: 'door', field: 'on', op: 'ne', value: true } }), DEVICES)).toContain('變成關');
    const beep = ok({ name: 'x', trigger: { type: 'time', at: '09:00', days: [1] }, actions: [{ type: 'command', deviceId: 'balcony', componentId: 'bell', name: 'beep', args: { durationMs: 500 } }] });
    expect(describeRule(beep, DEVICES)).toContain('讓「陽台」的「bell」響一聲');
  });

  it('提到的裝置或元件已被刪除時，照樣能描述並標註', () => {
    const rule = ok(WATERING);
    expect(describeRule(rule, [])).toContain('「balcony／soil」（已不存在）');
  });

  it('devicesUsedBy 列出規則牽涉的裝置', () => {
    expect(devicesUsedBy(ok(WATERING))).toEqual(['balcony']);
    const cross = ok({ ...WATERING, actions: [{ type: 'command', deviceId: 'living', componentId: 'lamp', name: 'toggle' }] });
    expect(devicesUsedBy(cross).sort()).toEqual(['balcony', 'living']);
    expect(devicesUsedBy(ok({ ...WATERING, trigger: { type: 'time', at: '07:00', days: [1] }, conditions: [], actions: [{ type: 'notify', message: 'hi' }] }))).toEqual([]);
  });
});
