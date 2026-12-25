import { describe, expect, it } from 'vitest';
import { validateRule, type RuleDefinition } from '@iot/core';
import { chartGeometry, formatValue, nearestDot, CHART } from '../src/chart';
import { keyToBytes } from '../src/push';
import { emptyAction, emptyForm, fieldsOf, formFromRule, hasCommands, hasEvents, hasState, resetTest, ruleFromForm, targets } from '../src/ruleForm';
import { makeDevice } from './fixtures';

const devices = [makeDevice({ labels: { lamp: '客廳的燈' } })];

describe('targets', () => {
  it('列出元件並依能力篩選，標籤用裝置名稱與元件名稱', () => {
    expect(targets(devices).map((t) => t.label)).toEqual(['客廳／客廳的燈', '客廳／door', '客廳／room', '客廳／soil', '客廳／bell']);
    expect(targets(devices, hasCommands).map((t) => t.value)).toEqual(['d1/lamp', 'd1/bell']);
    expect(targets(devices, hasEvents).map((t) => t.value)).toEqual(['d1/door']);
    expect(targets(devices, hasState)).toHaveLength(5);
    expect(fieldsOf(targets(devices), 'd1/room').map((f) => f.field)).toEqual(['temperature', 'humidity']);
    expect(fieldsOf(targets(devices), 'nope')).toEqual([]);
  });

  it('選了目標後帶入合理的預設', () => {
    const test = { target: 'd1/soil', field: '', op: 'eq' as const, value: 'x' };
    resetTest(test, targets(devices));
    expect(test).toEqual({ target: 'd1/soil', field: 'raw', op: 'lt', value: '' });
    test.target = 'd1/door';
    resetTest(test, targets(devices));
    expect(test).toEqual({ target: 'd1/door', field: 'on', op: 'eq', value: 'true' });
  });
});

describe('表單 ↔ 規則', () => {
  const RULE: RuleDefinition = {
    name: '自動澆水',
    enabled: true,
    cooldownSec: 600,
    trigger: { type: 'state', deviceId: 'd1', componentId: 'soil', field: 'ratio', op: 'lt', value: 0.3 },
    conditions: [
      { type: 'time_between', from: '06:00', to: '20:00' },
      { type: 'state', deviceId: 'd1', componentId: 'door', field: 'on', op: 'eq', value: false },
    ],
    actions: [
      { type: 'command', deviceId: 'd1', componentId: 'lamp', name: 'set', args: { on: true } },
      { type: 'delay', seconds: 10 },
      { type: 'command', deviceId: 'd1', componentId: 'lamp', name: 'set', args: { on: false } },
      { type: 'command', deviceId: 'd1', componentId: 'bell', name: 'beep', args: { durationMs: 500 } },
      { type: 'command', deviceId: 'd1', componentId: 'lamp', name: 'toggle', args: {} },
      { type: 'notify', message: '已經澆水' },
    ],
  };

  it('規則轉成表單再轉回來，內容不變（三種觸發方式）', () => {
    const variants: RuleDefinition[] = [
      RULE,
      { ...RULE, trigger: { type: 'time', at: '19:30', days: [1, 3, 5] } },
      { ...RULE, trigger: { type: 'event', deviceId: 'd1', componentId: 'door', name: 'changed' } },
    ];
    for (const rule of variants) {
      const result = validateRule(ruleFromForm(formFromRule(rule), devices), devices);
      if (!result.ok) throw new Error(result.issues.join(' / '));
      expect(result.rule).toEqual(rule);
    }
  });

  it('空白表單驗證不過，並指出缺什麼', () => {
    const result = validateRule(ruleFromForm(emptyForm(), devices), devices);
    expect(result.ok).toBe(false);
    expect(result.issues.join(' ')).toContain('取個名稱');
    expect(result.issues.join(' ')).toContain('至少加入一個');
  });

  it('數值沒填時不會被當成 0', () => {
    const form = formFromRule(RULE);
    form.state.value = '';
    const result = validateRule(ruleFromForm(form, devices), devices);
    expect(result.ok).toBe(false);
    expect(result.issues.join(' ')).toContain('要和一個數字比較');
  });

  it('數字輸入框交回數字（而非字串）時也能正確轉換', () => {
    const form = formFromRule(RULE);
    (form.state as { value: unknown }).value = 0.3;
    const result = validateRule(ruleFromForm(form, devices), devices);
    expect(result.ok && result.rule.trigger).toMatchObject({ value: 0.3 });
  });

  it('新增動作的預設值', () => {
    expect(emptyAction('delay')).toEqual({ kind: 'delay', seconds: 10 });
    expect(emptyAction('notify')).toEqual({ kind: 'notify', message: '' });
    expect(emptyAction('command')).toMatchObject({ kind: 'command', target: '', on: 'true' });
  });
});

describe('chartGeometry', () => {
  const pt = (at: number, value: number) => ({ at, value, min: value, max: value });

  it('數值：折線依時間由左到右，數值越大越高，且都在繪圖區內', () => {
    const g = chartGeometry([pt(0, 10), pt(50, 20), pt(100, 15)], 'number', 0, 100);
    expect(g.dots.map((d) => d.x)).toEqual([CHART.left, CHART.left + (CHART.width - CHART.left - CHART.right) / 2, CHART.width - CHART.right]);
    expect(g.dots[1]!.y).toBeLessThan(g.dots[2]!.y);
    expect(g.dots[2]!.y).toBeLessThan(g.dots[0]!.y);
    for (const d of g.dots) {
      expect(d.y).toBeGreaterThanOrEqual(CHART.top);
      expect(d.y).toBeLessThanOrEqual(CHART.height - CHART.bottom);
    }
    expect(g.path.startsWith('M')).toBe(true);
    expect(g.path.match(/L/g)).toHaveLength(2);
    expect(g.yTicks).toHaveLength(3);
    expect(g.yMin).toBeLessThan(10);
    expect(g.yMax).toBeGreaterThan(20);
  });

  it('所有值都相同時仍畫得出來（上下界不相等）', () => {
    const g = chartGeometry([pt(0, 25), pt(100, 25)], 'number', 0, 100);
    expect(g.yMax).toBeGreaterThan(g.yMin);
    expect(Number.isFinite(g.dots[0]!.y)).toBe(true);
  });

  it('開關：階梯線，刻度是開與關，最後的狀態延伸到現在', () => {
    const g = chartGeometry([pt(0, 0), pt(40, 1)], 'boolean', 0, 100);
    expect(g.yTicks.map((t) => t.label)).toEqual(['關', '開']);
    expect(g.path).toMatch(/^M[\d.]+,[\d.]+ H[\d.]+ V[\d.]+ H[\d.]+$/);
    expect(g.path.endsWith(`H${CHART.width - CHART.right}`)).toBe(true);
  });

  it('沒有資料', () => {
    const g = chartGeometry([], 'number', 0, 100);
    expect(g.path).toBe('');
    expect(g.dots).toEqual([]);
  });

  it('nearestDot 與 formatValue', () => {
    const dots = [{ x: 10 }, { x: 50 }, { x: 90 }];
    expect(nearestDot(dots, 0)).toEqual({ x: 10 });
    expect(nearestDot(dots, 60)).toEqual({ x: 50 });
    expect(nearestDot(dots, 999)).toEqual({ x: 90 });
    expect(nearestDot([], 5)).toBeUndefined();
    expect(formatValue(23.456, 'number')).toBe('23.5');
    expect(formatValue(0.2501, 'number')).toBe('0.25');
    expect(formatValue(1234.5, 'number')).toBe('1235');
    expect(formatValue(1, 'boolean')).toBe('開');
    expect(formatValue(0.2, 'boolean')).toBe('關');
  });
});

describe('keyToBytes', () => {
  it('把 base64url 的公鑰轉成位元組', () => {
    expect([...keyToBytes('AQID')]).toEqual([1, 2, 3]);
    expect([...keyToBytes('-_8')]).toEqual([251, 255]);
  });
});
