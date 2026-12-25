import { Ajv, type ValidateFunction } from 'ajv';
import {
  MESSAGE_SCHEMAS,
  PIN_FLAGS,
  findGpio,
  getComponentDef,
  type BoardDef,
  type ComponentDef,
  type GpioPin,
  type JsonSchema,
  type PinCapability,
  type Severity,
} from './catalog.js';
import { isValidId } from './topics.js';

export interface ComponentConfig {
  id: string;
  type: string;
  /** 角色名稱 → GPIO 編號。 */
  pins: Record<string, number>;
  options: Record<string, unknown>;
}

export interface DeviceConfig {
  version: number;
  components: ComponentConfig[];
}

export type IssueCode =
  | 'invalid_shape'
  | 'invalid_id'
  | 'duplicate_id'
  | 'unknown_type'
  | 'missing_pin'
  | 'unknown_role'
  | 'unknown_pin'
  | 'pin_capability'
  | 'pin_flag'
  | 'pin_conflict'
  | 'invalid_options';

export interface Issue {
  severity: Severity;
  code: IssueCode;
  /** 給使用者看的白話說明。 */
  message: string;
  componentId?: string;
  gpio?: number;
}

export interface ConfigValidation {
  /** 沒有 error 等級的問題時為 true（warning 與 info 不擋）。 */
  ok: boolean;
  issues: Issue[];
  /** ok 時提供：已補上選項預設值的元件清單。 */
  components?: ComponentConfig[];
}

export const MAX_COMPONENTS = 32;

const ajv = new Ajv({ allErrors: true, strict: false });
const ajvDefaults = new Ajv({ allErrors: true, strict: false, useDefaults: true });
const cache = new WeakMap<object, ValidateFunction>();
const cacheDefaults = new WeakMap<object, ValidateFunction>();

function compiled(schema: JsonSchema, withDefaults = false): ValidateFunction {
  const c = withDefaults ? cacheDefaults : cache;
  let fn = c.get(schema);
  if (!fn) {
    fn = (withDefaults ? ajvDefaults : ajv).compile(schema);
    c.set(schema, fn);
  }
  return fn;
}

function describeErrors(fn: ValidateFunction): string {
  return (fn.errors ?? [])
    .map((e) => `${e.instancePath ? e.instancePath.slice(1) + ' ' : ''}${e.message ?? ''}`.trim())
    .join('；');
}

const CAPABILITY_MISSING: Record<PinCapability, string> = {
  digital_in: '這支腳不能讀取訊號',
  digital_out: '這支腳不能輸出訊號',
  adc: '這支腳不能讀取類比電壓',
  pwm: '這支腳不能輸出可調頻率的訊號（PWM）',
  dac: '這支腳不能輸出類比電壓',
  pullup: '這支腳沒有內建上拉電阻',
};

/** 腳位缺少某能力時，若有對應的旗標就用它的白話解釋。 */
const CAPABILITY_FLAG: Partial<Record<PinCapability, string>> = {
  digital_out: 'input_only',
  adc: 'adc2',
  pullup: 'no_pull',
};

function explainMissing(pin: GpioPin, cap: PinCapability): string {
  const flag = CAPABILITY_FLAG[cap];
  if (flag !== undefined && pin.flags.includes(flag)) {
    const def = PIN_FLAGS[flag];
    if (def) return def.explain;
  }
  if (pin.flags.includes('flash')) return PIN_FLAGS.flash?.explain ?? CAPABILITY_MISSING[cap];
  return `${CAPABILITY_MISSING[cap]}，請換一支腳。`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 檢查一組元件設定能不能用在指定的板子上。
 * 瀏覽器（接線畫布即時提示）與伺服器（儲存前把關）共用這個函式。
 * labels 為元件代號 → 顯示名稱；有的話，訊息裡用名稱稱呼元件。
 */
export function validateDeviceConfig(
  input: unknown,
  board: BoardDef,
  labels: Readonly<Record<string, string>> = {},
): ConfigValidation {
  const shown = (componentId: string): string => labels[componentId] ?? componentId;
  const issues: Issue[] = [];
  const shapeError = (message: string): ConfigValidation => ({
    ok: false,
    issues: [{ severity: 'error', code: 'invalid_shape', message }],
  });

  if (!Array.isArray(input)) return shapeError('元件清單必須是陣列。');
  if (input.length > MAX_COMPONENTS) {
    return shapeError(`一塊板子最多 ${MAX_COMPONENTS} 個元件，目前有 ${input.length} 個。`);
  }

  const result: ComponentConfig[] = [];
  const seenIds = new Set<string>();
  /** GPIO → 已使用它的元件 id。 */
  const usedPins = new Map<number, string>();

  input.forEach((raw, i) => {
    if (!isRecord(raw)) {
      issues.push({ severity: 'error', code: 'invalid_shape', message: `第 ${i + 1} 個元件的格式不正確。` });
      return;
    }
    const id = raw.id;
    if (typeof id !== 'string' || !isValidId(id)) {
      issues.push({
        severity: 'error',
        code: 'invalid_id',
        message: `第 ${i + 1} 個元件的代號不合法。代號只能用英文、數字、底線和連字號，最長 32 個字。`,
      });
      return;
    }
    if (seenIds.has(id)) {
      issues.push({ severity: 'error', code: 'duplicate_id', componentId: id, message: `代號「${id}」重複了，每個元件的代號必須不同。` });
      return;
    }
    seenIds.add(id);

    const def: ComponentDef | undefined = typeof raw.type === 'string' ? getComponentDef(raw.type) : undefined;
    if (!def) {
      issues.push({ severity: 'error', code: 'unknown_type', componentId: id, message: `「${id}」的元件類型「${String(raw.type)}」不存在。` });
      return;
    }
    const name = `「${shown(id)}」（${def.title}）`;

    // 選項：補預設值並驗證。
    const options: Record<string, unknown> = isRecord(raw.options) ? { ...raw.options } : {};
    if (raw.options !== undefined && !isRecord(raw.options)) {
      issues.push({ severity: 'error', code: 'invalid_options', componentId: id, message: `${name}的選項格式不正確。` });
    }
    const checkOptions = compiled(def.options, true);
    if (!checkOptions(options)) {
      issues.push({ severity: 'error', code: 'invalid_options', componentId: id, message: `${name}的選項不正確：${describeErrors(checkOptions)}。` });
    }

    // 腳位。
    const rawPins = isRecord(raw.pins) ? raw.pins : {};
    if (!isRecord(raw.pins)) {
      issues.push({ severity: 'error', code: 'invalid_shape', componentId: id, message: `${name}沒有指定腳位。` });
    }
    const pins: Record<string, number> = {};
    for (const role of Object.keys(rawPins)) {
      if (!def.pins.some((p) => p.role === role)) {
        issues.push({ severity: 'error', code: 'unknown_role', componentId: id, message: `${name}沒有叫「${role}」的接腳。` });
      }
    }
    for (const role of def.pins) {
      const gpio = rawPins[role.role];
      if (gpio === undefined || gpio === null) {
        issues.push({ severity: 'error', code: 'missing_pin', componentId: id, message: `${name}的「${role.title}」還沒有接到板子上。` });
        continue;
      }
      if (typeof gpio !== 'number' || !Number.isInteger(gpio)) {
        issues.push({ severity: 'error', code: 'invalid_shape', componentId: id, message: `${name}的「${role.title}」腳位必須是整數。` });
        continue;
      }
      const pin = findGpio(board, gpio);
      if (!pin) {
        issues.push({ severity: 'error', code: 'unknown_pin', componentId: id, gpio, message: `${name}的「${role.title}」指定了 GPIO ${gpio}，但「${board.title}」上沒有這支腳。` });
        continue;
      }
      pins[role.role] = gpio;
      const where = `${name}的「${role.title}」接在板子上標示「${pin.label}」的腳`;

      const other = usedPins.get(gpio);
      if (other !== undefined) {
        issues.push({ severity: 'error', code: 'pin_conflict', componentId: id, gpio, message: `${where}，但這支腳已經被「${shown(other)}」使用。一支腳只能接一個元件。` });
      } else {
        usedPins.set(gpio, id);
      }

      const required = new Set<PinCapability>(role.requires);
      for (const cr of def.conditionalRequires ?? []) {
        if (cr.role === role.role && options[cr.option] === cr.equals) cr.requires.forEach((c) => required.add(c));
      }
      const missing = [...required].filter((c) => !pin.caps.includes(c));
      // 同一支腳缺多種能力時，只報最根本的一個，避免洗版。
      const first = missing[0];
      if (first !== undefined) {
        issues.push({ severity: 'error', code: 'pin_capability', componentId: id, gpio, message: `${where}。${explainMissing(pin, first)}` });
        continue;
      }
      for (const flag of pin.flags) {
        const flagDef = PIN_FLAGS[flag];
        if (!flagDef || flagDef.severity === 'info') continue;
        issues.push({
          severity: flagDef.severity,
          code: 'pin_flag',
          componentId: id,
          gpio,
          message: `${where}。${flagDef.explain}${pin.note ? `（${pin.note}）` : ''}`,
        });
      }
    }

    result.push({ id, type: def.type, pins, options });
  });

  const ok = !issues.some((x) => x.severity === 'error');
  return ok ? { ok, issues, components: result } : { ok, issues };
}

/** 檢查指令名稱與參數；合法回傳 undefined，否則回傳白話錯誤訊息。 */
export function validateCommand(def: ComponentDef, name: string, args: unknown): string | undefined {
  const cmd = Object.hasOwn(def.commands, name) ? def.commands[name] : undefined;
  if (!cmd) {
    const names = Object.keys(def.commands);
    return names.length === 0
      ? `${def.title}不接受任何指令。`
      : `${def.title}沒有「${name}」這個指令，可用的指令：${names.join('、')}。`;
  }
  const check = compiled(cmd.args);
  return check(args) ? undefined : `指令「${name}」的參數不正確：${describeErrors(check)}。`;
}

export function isValidState(def: ComponentDef, state: unknown): boolean {
  return compiled(def.state)(state);
}

export function isValidEvent(def: ComponentDef, name: string, payload: unknown): boolean {
  const ev = Object.hasOwn(def.events, name) ? def.events[name] : undefined;
  return ev !== undefined && compiled(ev.payload)(payload);
}

export interface HelloMessage {
  contractVersion: number;
  firmware: string;
  chip: string;
  components: string[];
  mac?: string;
  configVersion?: number;
}

export interface EventMessage {
  name: string;
  payload: Record<string, unknown>;
}

function messageValidator(name: string): ValidateFunction {
  const schema = MESSAGE_SCHEMAS[name]?.schema;
  if (!schema) throw new Error(`messages.json 沒有 ${name} 的 schema`);
  return compiled(schema);
}

export function parseHello(data: unknown): HelloMessage | undefined {
  return messageValidator('hello')(data) ? (data as HelloMessage) : undefined;
}

export function parseEventMessage(data: unknown): EventMessage | undefined {
  return messageValidator('event')(data) ? (data as EventMessage) : undefined;
}

export function isValidConfigMessage(data: unknown): data is DeviceConfig {
  return messageValidator('config')(data);
}

export function isValidCommandMessage(data: unknown): boolean {
  return messageValidator('cmd')(data);
}
