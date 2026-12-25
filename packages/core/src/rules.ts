// 自動化規則：格式、驗證、判斷與白話描述。
// 這裡是規則格式唯一的定義；網頁表單、伺服器的規則引擎、之後的 AI 連接介面都用它。
import { getComponentDef, type ComponentDef } from './catalog.js';
import { validateCommand, type ComponentConfig } from './validate.js';

export type CompareOp = 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'ne';

/** 指向某台裝置某個元件的某個狀態欄位，例如「陽台／土壤／ratio」。 */
export interface StateRef {
  deviceId: string;
  componentId: string;
  field: string;
}

export interface StateTest extends StateRef {
  op: CompareOp;
  value: number | boolean;
}

export type RuleTrigger =
  /** 每週指定的幾天、在指定時間（伺服器所在時區）觸發。days：0＝週日 … 6＝週六。 */
  | { type: 'time'; at: string; days: number[] }
  /** 狀態「變成」符合條件的那一刻觸發一次；持續符合不會重複觸發。 */
  | ({ type: 'state' } & StateTest)
  /** 元件發出事件時觸發，例如開關的 changed。 */
  | { type: 'event'; deviceId: string; componentId: string; name: string };

export type RuleCondition =
  | ({ type: 'state' } & StateTest)
  /** 目前時間在 from 與 to 之間（可跨午夜，例如 22:00–06:00）。 */
  | { type: 'time_between'; from: string; to: string };

export type RuleAction =
  | { type: 'command'; deviceId: string; componentId: string; name: string; args: Record<string, unknown> }
  | { type: 'delay'; seconds: number }
  | { type: 'notify'; message: string };

export interface RuleDefinition {
  name: string;
  enabled: boolean;
  trigger: RuleTrigger;
  /** 觸發時還要同時成立的條件；全部成立才執行。 */
  conditions: RuleCondition[];
  /** 依序執行。 */
  actions: RuleAction[];
  /** 執行後多少秒內不再執行，避免數值在門檻附近抖動時反覆動作。 */
  cooldownSec: number;
}

export const RULE_LIMITS = {
  nameLength: 60,
  conditions: 10,
  actions: 20,
  delaySeconds: 3600,
  totalDelaySeconds: 3600,
  messageLength: 200,
  cooldownSec: 86400,
} as const;

/** 規則會參照到的裝置資訊（DeviceView 符合這個形狀）。 */
export interface RuleDevice {
  id: string;
  name: string;
  config: { components: Pick<ComponentConfig, 'id' | 'type'>[] };
  labels?: Record<string, string>;
}

export interface StateField {
  field: string;
  title: string;
  kind: 'number' | 'boolean';
  min?: number;
  max?: number;
}

/** 某種元件有哪些狀態欄位可以拿來當條件。 */
export function stateFields(def: ComponentDef): StateField[] {
  const props = (def.state.properties ?? {}) as Record<string, Record<string, unknown>>;
  return Object.entries(props).flatMap(([field, schema]) => {
    const kind = schema.type === 'boolean' ? 'boolean' : schema.type === 'number' || schema.type === 'integer' ? 'number' : undefined;
    if (!kind) return [];
    return [
      {
        field,
        title: typeof schema.title === 'string' ? schema.title : kind === 'boolean' ? '開關狀態' : field,
        kind,
        ...(typeof schema.minimum === 'number' ? { min: schema.minimum } : {}),
        ...(typeof schema.maximum === 'number' ? { max: schema.maximum } : {}),
      },
    ];
  });
}

export function compare(op: CompareOp, actual: unknown, expected: number | boolean): boolean {
  if (typeof actual !== typeof expected) return false;
  switch (op) {
    case 'eq': return actual === expected;
    case 'ne': return actual !== expected;
    case 'lt': return (actual as number) < (expected as number);
    case 'lte': return (actual as number) <= (expected as number);
    case 'gt': return (actual as number) > (expected as number);
    case 'gte': return (actual as number) >= (expected as number);
  }
}

/** 以目前的狀態判斷一個條件；還沒有狀態（元件尚未回報）時回傳 undefined。 */
export function testState(test: StateTest, state: unknown): boolean | undefined {
  if (typeof state !== 'object' || state === null) return undefined;
  const actual = (state as Record<string, unknown>)[test.field];
  if (actual === undefined) return undefined;
  return compare(test.op, actual, test.value);
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** hhmm 是否落在 from–to 之間（含 from、不含 to）；from 比 to 晚表示跨午夜。from 等於 to 視為全天。 */
export function inTimeRange(hhmm: string, from: string, to: string): boolean {
  if (from === to) return true;
  return from < to ? hhmm >= from && hhmm < to : hhmm >= from || hhmm < to;
}

/** 某個時刻在指定時區的「時:分」與星期幾（0＝週日）。 */
export function localClock(date: Date, timeZone: string): { hhmm: string; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { hhmm: `${get('hour')}:${get('minute')}`, day };
}

// ---------- 驗證 ----------

export type RuleValidation = { ok: true; rule: RuleDefinition; issues: [] } | { ok: false; issues: string[] };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const OPS: CompareOp[] = ['lt', 'lte', 'gt', 'gte', 'eq', 'ne'];

/**
 * 檢查一份規則：格式、數量上限，以及它提到的裝置、元件、欄位、指令是否都存在且合理。
 * 問題以白話列出，可以直接給使用者（或 AI）看。
 */
export function validateRule(input: unknown, devices: readonly RuleDevice[]): RuleValidation {
  const issues: string[] = [];
  if (!isRecord(input)) return { ok: false, issues: ['規則的格式不正確。'] };

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '') issues.push('請幫這條規則取個名稱。');
  else if (name.length > RULE_LIMITS.nameLength) issues.push(`名稱最長 ${RULE_LIMITS.nameLength} 個字。`);
  const enabled = input.enabled === undefined ? true : input.enabled;
  if (typeof enabled !== 'boolean') issues.push('「啟用」必須是開或關。');
  const cooldownSec = input.cooldownSec === undefined ? 0 : input.cooldownSec;
  if (typeof cooldownSec !== 'number' || !Number.isInteger(cooldownSec) || cooldownSec < 0 || cooldownSec > RULE_LIMITS.cooldownSec) {
    issues.push(`冷卻時間必須是 0 到 ${RULE_LIMITS.cooldownSec} 秒之間的整數。`);
  }

  const component = (deviceId: unknown, componentId: unknown, where: string) => {
    const device = devices.find((d) => d.id === deviceId);
    if (!device) {
      issues.push(`${where}：找不到裝置「${String(deviceId)}」。`);
      return undefined;
    }
    const config = device.config.components.find((c) => c.id === componentId);
    const def = config ? getComponentDef(config.type) : undefined;
    if (!config || !def) {
      issues.push(`${where}：「${device.name}」上沒有元件「${String(componentId)}」。`);
      return undefined;
    }
    return { device, def, label: device.labels?.[config.id] ?? config.id };
  };

  const stateTest = (raw: Record<string, unknown>, where: string): StateTest | undefined => {
    const found = component(raw.deviceId, raw.componentId, where);
    if (!found) return undefined;
    const field = stateFields(found.def).find((f) => f.field === raw.field);
    if (!field) {
      issues.push(`${where}：${found.def.title}沒有「${String(raw.field)}」這個數值可以判斷。`);
      return undefined;
    }
    if (!OPS.includes(raw.op as CompareOp)) {
      issues.push(`${where}：不認得的比較方式「${String(raw.op)}」。`);
      return undefined;
    }
    const op = raw.op as CompareOp;
    if (field.kind === 'boolean') {
      if (typeof raw.value !== 'boolean') {
        issues.push(`${where}：「${field.title}」只有開與關，請指定其中一個。`);
        return undefined;
      }
      if (op !== 'eq' && op !== 'ne') {
        issues.push(`${where}：開關狀態只能判斷「是」或「不是」，不能比大小。`);
        return undefined;
      }
    } else {
      if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) {
        issues.push(`${where}：「${field.title}」要和一個數字比較。`);
        return undefined;
      }
      if ((field.min !== undefined && raw.value < field.min) || (field.max !== undefined && raw.value > field.max)) {
        issues.push(`${where}：「${field.title}」的範圍是 ${field.min ?? '−∞'} 到 ${field.max ?? '∞'}，${raw.value} 永遠不會成立。`);
        return undefined;
      }
    }
    return { deviceId: String(raw.deviceId), componentId: String(raw.componentId), field: field.field, op, value: raw.value as number | boolean };
  };

  // 觸發方式
  let trigger: RuleTrigger | undefined;
  const t = input.trigger;
  if (!isRecord(t)) {
    issues.push('請選擇這條規則在什麼時候觸發。');
  } else if (t.type === 'time') {
    const days = Array.isArray(t.days) ? [...new Set(t.days)].sort() : [];
    if (typeof t.at !== 'string' || !HHMM.test(t.at)) issues.push('觸發時間的格式要是「時:分」，例如 07:30。');
    else if (days.length === 0 || !days.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6)) issues.push('請至少選擇一天。');
    else trigger = { type: 'time', at: t.at, days: days as number[] };
  } else if (t.type === 'state') {
    const test = stateTest(t, '觸發條件');
    if (test) trigger = { type: 'state', ...test };
  } else if (t.type === 'event') {
    const found = component(t.deviceId, t.componentId, '觸發條件');
    if (found) {
      if (typeof t.name !== 'string' || !Object.hasOwn(found.def.events, t.name)) {
        const names = Object.keys(found.def.events);
        issues.push(names.length ? `觸發條件：${found.def.title}沒有「${String(t.name)}」這個事件，可用的有：${names.join('、')}。` : `觸發條件：${found.def.title}不會發出事件，請改用「數值或狀態變化」。`);
      } else {
        trigger = { type: 'event', deviceId: String(t.deviceId), componentId: String(t.componentId), name: t.name };
      }
    }
  } else {
    issues.push(`不認得的觸發方式「${String(t.type)}」。`);
  }

  // 附加條件
  const conditions: RuleCondition[] = [];
  const rawConditions = input.conditions === undefined ? [] : input.conditions;
  if (!Array.isArray(rawConditions)) issues.push('附加條件的格式不正確。');
  else if (rawConditions.length > RULE_LIMITS.conditions) issues.push(`附加條件最多 ${RULE_LIMITS.conditions} 個。`);
  else {
    rawConditions.forEach((c, i) => {
      const where = `第 ${i + 1} 個附加條件`;
      if (!isRecord(c)) issues.push(`${where}：格式不正確。`);
      else if (c.type === 'state') {
        const test = stateTest(c, where);
        if (test) conditions.push({ type: 'state', ...test });
      } else if (c.type === 'time_between') {
        if (typeof c.from !== 'string' || typeof c.to !== 'string' || !HHMM.test(c.from) || !HHMM.test(c.to)) issues.push(`${where}：時間的格式要是「時:分」。`);
        else conditions.push({ type: 'time_between', from: c.from, to: c.to });
      } else issues.push(`${where}：不認得的條件種類「${String(c.type)}」。`);
    });
  }

  // 動作
  const actions: RuleAction[] = [];
  const rawActions = input.actions;
  if (!Array.isArray(rawActions) || rawActions.length === 0) issues.push('請至少加入一個要執行的動作。');
  else if (rawActions.length > RULE_LIMITS.actions) issues.push(`動作最多 ${RULE_LIMITS.actions} 個。`);
  else {
    let totalDelay = 0;
    rawActions.forEach((a, i) => {
      const where = `第 ${i + 1} 個動作`;
      if (!isRecord(a)) issues.push(`${where}：格式不正確。`);
      else if (a.type === 'command') {
        const found = component(a.deviceId, a.componentId, where);
        if (!found) return;
        const args = a.args === undefined ? {} : a.args;
        const problem = typeof a.name !== 'string' ? '沒有指定要做什麼。' : validateCommand(found.def, a.name, args);
        if (problem) issues.push(`${where}（${found.label}）：${problem}`);
        else actions.push({ type: 'command', deviceId: String(a.deviceId), componentId: String(a.componentId), name: a.name as string, args: args as Record<string, unknown> });
      } else if (a.type === 'delay') {
        if (typeof a.seconds !== 'number' || !Number.isFinite(a.seconds) || a.seconds <= 0 || a.seconds > RULE_LIMITS.delaySeconds) {
          issues.push(`${where}：等待時間要在 0 到 ${RULE_LIMITS.delaySeconds} 秒之間。`);
        } else {
          totalDelay += a.seconds;
          actions.push({ type: 'delay', seconds: a.seconds });
        }
      } else if (a.type === 'notify') {
        const message = typeof a.message === 'string' ? a.message.trim() : '';
        if (message === '') issues.push(`${where}：通知的內容是空的。`);
        else if (message.length > RULE_LIMITS.messageLength) issues.push(`${where}：通知內容最長 ${RULE_LIMITS.messageLength} 個字。`);
        else actions.push({ type: 'notify', message });
      } else issues.push(`${where}：不認得的動作種類「${String(a.type)}」。`);
    });
    if (totalDelay > RULE_LIMITS.totalDelaySeconds) issues.push(`所有等待時間加起來不能超過 ${RULE_LIMITS.totalDelaySeconds} 秒。`);
    if (actions.length > 0 && actions.every((a) => a.type === 'delay')) issues.push('只有等待、沒有實際動作的規則不會有任何效果。');
    if (actions.at(-1)?.type === 'delay' && issues.length === 0) issues.push('最後一個動作是等待，等完之後沒有要做的事；請移除它或在後面加上動作。');
  }

  if (issues.length > 0 || !trigger) return { ok: false, issues: issues.length ? issues : ['規則不完整。'] };
  return { ok: true, issues: [], rule: { name, enabled: enabled as boolean, trigger, conditions, actions, cooldownSec: cooldownSec as number } };
}

// ---------- 白話描述 ----------

const OP_TEXT: Record<CompareOp, string> = { lt: '低於', lte: '不高於', gt: '高於', gte: '不低於', eq: '等於', ne: '不等於' };
const DAY_TEXT = ['日', '一', '二', '三', '四', '五', '六'];

function describeDays(days: number[]): string {
  const key = [...days].sort().join('');
  if (key === '0123456') return '每天';
  if (key === '12345') return '週一到週五';
  if (key === '06') return '週末';
  return `每週${[...days].sort().map((d) => DAY_TEXT[d]).join('、')}`;
}

/** 把規則寫成一句人看得懂的話，列表與確認畫面用。找不到的裝置或元件會以代號顯示並標註。 */
export function describeRule(rule: RuleDefinition, devices: readonly RuleDevice[]): string {
  const target = (deviceId: string, componentId: string) => {
    const device = devices.find((d) => d.id === deviceId);
    const config = device?.config.components.find((c) => c.id === componentId);
    const def = config ? getComponentDef(config.type) : undefined;
    const name = device && config ? `「${device.name}」的「${device.labels?.[config.id] ?? config.id}」` : `「${deviceId}／${componentId}」（已不存在）`;
    return { name, def };
  };
  const test = (s: StateTest) => {
    const { name, def } = target(s.deviceId, s.componentId);
    const field = def ? stateFields(def).find((f) => f.field === s.field) : undefined;
    if (typeof s.value === 'boolean') return `${name}${(s.op === 'eq') === s.value ? '是開的' : '是關的'}`;
    return `${name}的${field?.title ?? s.field}${OP_TEXT[s.op]} ${s.value}`;
  };

  let when: string;
  if (rule.trigger.type === 'time') when = `${describeDays(rule.trigger.days)} ${rule.trigger.at}`;
  else if (rule.trigger.type === 'state') {
    const s = rule.trigger;
    const { name, def } = target(s.deviceId, s.componentId);
    const field = def ? stateFields(def).find((f) => f.field === s.field) : undefined;
    when = typeof s.value === 'boolean'
      ? `當${name}變成${(s.op === 'eq') === s.value ? '開' : '關'}`
      : `當${name}的${field?.title ?? s.field}變得${OP_TEXT[s.op]} ${s.value}`;
  } else {
    const { name, def } = target(rule.trigger.deviceId, rule.trigger.componentId);
    when = `當${name}發生「${def?.events[rule.trigger.name]?.title ?? rule.trigger.name}」`;
  }

  const conditions = rule.conditions.map((c) => (c.type === 'state' ? test(c) : `時間在 ${c.from} 到 ${c.to} 之間`));
  const actions = rule.actions.map((a) => {
    if (a.type === 'delay') return `等 ${a.seconds} 秒`;
    if (a.type === 'notify') return `通知「${a.message}」`;
    const { name, def } = target(a.deviceId, a.componentId);
    if (a.name === 'set' && typeof a.args.on === 'boolean') return `${a.args.on ? '打開' : '關閉'}${name}`;
    if (a.name === 'toggle') return `切換${name}`;
    return `讓${name}${def?.commands[a.name]?.title ?? a.name}`;
  });

  return `${when}${conditions.length ? `，而且${conditions.join('、')}` : ''}：${actions.join(' → ')}`;
}

/** 規則提到了哪些裝置（刪除裝置前提醒使用者用）。 */
export function devicesUsedBy(rule: RuleDefinition): string[] {
  const ids = new Set<string>();
  if (rule.trigger.type !== 'time') ids.add(rule.trigger.deviceId);
  for (const c of rule.conditions) if (c.type === 'state') ids.add(c.deviceId);
  for (const a of rule.actions) if (a.type === 'command') ids.add(a.deviceId);
  return [...ids];
}
