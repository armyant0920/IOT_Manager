// 規則編輯表單的資料模型，以及它和規則格式（@iot/core 的 RuleDefinition）之間的轉換。
// 表單為了好輸入，欄位都是字串或數字；送出前轉成規則格式，再交給 validateRule 把關。
import { getComponentDef, stateFields, type CompareOp, type ComponentDef, type DeviceView, type RuleDefinition, type StateField } from '@iot/core';

export interface TestForm {
  /** 「裝置代號/元件代號」。 */
  target: string;
  field: string;
  op: CompareOp;
  /** 數字欄位為數字字串；開關欄位為 'true' 或 'false'。 */
  value: string;
}

export type ConditionForm = ({ kind: 'state' } & TestForm) | { kind: 'time_between'; from: string; to: string };

export type ActionForm =
  | { kind: 'command'; target: string; name: string; on: 'true' | 'false'; durationMs: number }
  | { kind: 'delay'; seconds: number }
  | { kind: 'notify'; message: string };

export interface RuleForm {
  name: string;
  enabled: boolean;
  cooldownSec: number;
  triggerType: 'time' | 'state' | 'event';
  time: { at: string; days: number[] };
  state: TestForm;
  event: { target: string; name: string };
  conditions: ConditionForm[];
  actions: ActionForm[];
}

export interface Target {
  value: string;
  label: string;
  def: ComponentDef;
}

/** 所有裝置上的所有元件，可依元件定義篩選（例如只要能下指令的）。 */
export function targets(devices: readonly DeviceView[], accept: (def: ComponentDef) => boolean = () => true): Target[] {
  return devices.flatMap((d) =>
    d.config.components.flatMap((c) => {
      const def = getComponentDef(c.type);
      return def && accept(def) ? [{ value: `${d.id}/${c.id}`, label: `${d.name}／${d.labels[c.id] ?? c.id}`, def }] : [];
    }),
  );
}

export const hasState = (def: ComponentDef) => stateFields(def).length > 0;
export const hasCommands = (def: ComponentDef) => Object.keys(def.commands).length > 0;
export const hasEvents = (def: ComponentDef) => Object.keys(def.events).length > 0;

export function fieldsOf(list: readonly Target[], target: string): StateField[] {
  const found = list.find((t) => t.value === target);
  return found ? stateFields(found.def) : [];
}

const split = (target: string) => {
  const i = target.indexOf('/');
  return { deviceId: target.slice(0, i), componentId: target.slice(i + 1) };
};

export const emptyTest = (): TestForm => ({ target: '', field: '', op: 'lt', value: '' });

export function emptyForm(): RuleForm {
  return {
    name: '',
    enabled: true,
    cooldownSec: 0,
    triggerType: 'state',
    time: { at: '07:00', days: [0, 1, 2, 3, 4, 5, 6] },
    state: emptyTest(),
    event: { target: '', name: '' },
    conditions: [],
    actions: [],
  };
}

export function emptyAction(kind: ActionForm['kind']): ActionForm {
  if (kind === 'delay') return { kind, seconds: 10 };
  if (kind === 'notify') return { kind, message: '' };
  return { kind, target: '', name: '', on: 'true', durationMs: 1000 };
}

/** 選了目標之後，把欄位與比較方式設成合理的預設，使用者通常只需要再填數值。 */
export function resetTest(test: TestForm, list: readonly Target[]): void {
  const first = fieldsOf(list, test.target)[0];
  test.field = first?.field ?? '';
  test.op = first?.kind === 'boolean' ? 'eq' : 'lt';
  test.value = first?.kind === 'boolean' ? 'true' : '';
}

function testToRule(test: TestForm, list: readonly Target[]) {
  const field = fieldsOf(list, test.target).find((f) => f.field === test.field);
  // 數字輸入框交回來的可能是數字而不是字串，一律先轉成字串再判斷。
  const text = String(test.value ?? '').trim();
  const value = field?.kind === 'boolean' ? text === 'true' : text === '' ? Number.NaN : Number(text);
  return { ...split(test.target), field: test.field, op: test.op, value };
}

/** 表單 → 規則草稿。結果還沒驗證，要交給 validateRule。 */
export function ruleFromForm(form: RuleForm, devices: readonly DeviceView[]): unknown {
  const all = targets(devices);
  const trigger =
    form.triggerType === 'time'
      ? { type: 'time', at: form.time.at, days: form.time.days }
      : form.triggerType === 'state'
        ? { type: 'state', ...testToRule(form.state, all) }
        : { type: 'event', ...split(form.event.target), name: form.event.name };
  return {
    name: form.name,
    enabled: form.enabled,
    cooldownSec: form.cooldownSec,
    trigger,
    conditions: form.conditions.map((c) => (c.kind === 'state' ? { type: 'state', ...testToRule(c, all) } : { type: 'time_between', from: c.from, to: c.to })),
    actions: form.actions.map((a) => {
      if (a.kind === 'delay') return { type: 'delay', seconds: a.seconds };
      if (a.kind === 'notify') return { type: 'notify', message: a.message };
      const args = a.name === 'set' ? { on: a.on === 'true' } : a.name === 'beep' ? { durationMs: a.durationMs } : {};
      return { type: 'command', ...split(a.target), name: a.name, args };
    }),
  };
}

/** 既有規則 → 表單（編輯時用）。 */
export function formFromRule(rule: RuleDefinition): RuleForm {
  const form = emptyForm();
  form.name = rule.name;
  form.enabled = rule.enabled;
  form.cooldownSec = rule.cooldownSec;
  form.triggerType = rule.trigger.type;
  const toTest = (s: { deviceId: string; componentId: string; field: string; op: CompareOp; value: number | boolean }): TestForm => ({
    target: `${s.deviceId}/${s.componentId}`,
    field: s.field,
    op: s.op,
    value: String(s.value),
  });
  if (rule.trigger.type === 'time') form.time = { at: rule.trigger.at, days: [...rule.trigger.days] };
  else if (rule.trigger.type === 'state') form.state = toTest(rule.trigger);
  else form.event = { target: `${rule.trigger.deviceId}/${rule.trigger.componentId}`, name: rule.trigger.name };
  form.conditions = rule.conditions.map((c) => (c.type === 'state' ? { kind: 'state', ...toTest(c) } : { kind: 'time_between', from: c.from, to: c.to }));
  form.actions = rule.actions.map((a) => {
    if (a.type === 'delay') return { kind: 'delay', seconds: a.seconds };
    if (a.type === 'notify') return { kind: 'notify', message: a.message };
    return {
      kind: 'command',
      target: `${a.deviceId}/${a.componentId}`,
      name: a.name,
      on: a.args.on === false ? 'false' : 'true',
      durationMs: typeof a.args.durationMs === 'number' ? a.args.durationMs : 1000,
    };
  });
  return form;
}

export const OP_LABELS: Record<CompareOp, string> = { lt: '低於', lte: '不高於', gt: '高於', gte: '不低於', eq: '等於', ne: '不等於' };
export const DAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
