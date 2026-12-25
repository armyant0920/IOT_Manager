import { rawBoards, rawComponents, rawMessages, rawPinFlags } from './generated/contract.js';

export type PinCapability = 'digital_in' | 'digital_out' | 'adc' | 'pwm' | 'dac' | 'pullup';
export type Severity = 'error' | 'warning' | 'info';
export type JsonSchema = Record<string, unknown>;

export interface PinFlagDef {
  severity: Severity;
  /** 給使用者看的短名稱。 */
  title: string;
  /** 白話說明：這代表什麼、該怎麼辦。 */
  explain: string;
}

interface PinPosition {
  side: 'left' | 'right';
  /** 該側由上往下的順序，從 0 開始。 */
  index: number;
  /** 板子上印的字。 */
  label: string;
}

export interface GpioPin extends PinPosition {
  kind: 'gpio';
  gpio: number;
  caps: PinCapability[];
  flags: string[];
  note?: string;
}

export interface FixedPin extends PinPosition {
  kind: 'power_3v3' | 'power_5v' | 'ground' | 'reset';
}

export type BoardPin = GpioPin | FixedPin;

export interface BoardDef {
  id: string;
  title: string;
  description: string;
  chip: string;
  firmwareTarget: string;
  logicVoltage: number;
  usbAt: 'top' | 'bottom';
  pins: BoardPin[];
  /** 匯出 Wokwi 模擬檔用；沒有則不支援匯出。 */
  wokwi?: { part: string; pinNames?: Record<string, string> };
}

export interface ComponentPinRole {
  role: string;
  title: string;
  requires: PinCapability[];
}

export interface ConditionalRequirement {
  option: string;
  equals: unknown;
  role: string;
  requires: PinCapability[];
}

export interface TerminalDef {
  id: string;
  /** 元件上印的字，例如 VCC、IN。 */
  title: string;
  kind: 'signal' | 'power' | 'ground';
  /** signal：對應 pins 的哪個角色。 */
  role?: string;
  /** power：可以接板子的哪種電源腳，第一個為首選。 */
  accepts?: ('power_3v3' | 'power_5v')[];
  /** power：為什麼要這樣接。 */
  note?: string;
  /** 只有在某個選項等於某值時才有這支接腳。 */
  when?: { option: string; equals: unknown };
}

export interface ComponentDef {
  type: string;
  title: string;
  description: string;
  category: 'actuator' | 'sensor';
  pins: ComponentPinRole[];
  conditionalRequires?: ConditionalRequirement[];
  terminals: TerminalDef[];
  cautions: string[];
  wokwi?: { part: string; terminals: Record<string, string> };
  options: JsonSchema;
  state: JsonSchema;
  commands: Record<string, { title: string; args: JsonSchema }>;
  events: Record<string, { title: string; payload: JsonSchema }>;
}

// 這些 JSON 的結構已由 scripts/contract.mjs 依 contract/schema 驗證過，這裡直接轉型。
export const BOARDS: readonly BoardDef[] = rawBoards as BoardDef[];
export const COMPONENTS: readonly ComponentDef[] = rawComponents as ComponentDef[];
export const PIN_FLAGS: Readonly<Record<string, PinFlagDef>> = rawPinFlags as Record<string, PinFlagDef>;
export const MESSAGE_SCHEMAS = rawMessages as unknown as Readonly<
  Record<string, { encoding: 'text' | 'json'; schema?: JsonSchema; values?: string[] }>
>;

export function getBoard(id: string): BoardDef | undefined {
  return BOARDS.find((b) => b.id === id);
}

export function getComponentDef(type: string): ComponentDef | undefined {
  return COMPONENTS.find((c) => c.type === type);
}

export function findGpio(board: BoardDef, gpio: number): GpioPin | undefined {
  return board.pins.find((p): p is GpioPin => p.kind === 'gpio' && p.gpio === gpio);
}
