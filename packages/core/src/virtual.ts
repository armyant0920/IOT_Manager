import { COMPONENTS, getComponentDef, type ComponentDef } from './catalog.js';
import { CONTRACT_VERSION, parseTopic, topicFor } from './topics.js';
import {
  isValidCommandMessage,
  isValidConfigMessage,
  isValidState,
  validateCommand,
  type ComponentConfig,
  type DeviceConfig,
} from './validate.js';

type State = Record<string, unknown>;

/** 行為執行時可用的工具。 */
interface BehaviorContext {
  options: Record<string, unknown>;
  /** 排程稍後更新狀態（例如蜂鳴器響完自動關）；同一個元件只保留最後一個排程。 */
  later(ms: number, next: State): void;
  cancelLater(): void;
}

/**
 * 一種元件在虛擬板上的行為。合約（contract/components）定義「長什麼樣」，
 * 這裡定義「怎麼動」；實體韌體的元件驅動必須表現得一樣。
 */
interface VirtualBehavior {
  initial(options: Record<string, unknown>): State;
  /** 處理已通過合約驗證的指令，回傳新狀態。 */
  command?(state: State, name: string, args: Record<string, unknown>, ctx: BehaviorContext): State;
  /**
   * 模擬外界變化（有人按了按鈕、溫度變了）。回傳新狀態，或白話錯誤訊息。
   * 沒有這個函式的元件（致動器）不接受模擬輸入。
   */
  input?(state: State, values: Record<string, unknown>): State | string;
  /**
   * 換設定或重新啟動後，要不要沿用先前的狀態。預設沿用；
   * 有時效性的狀態（蜂鳴器正在響）不該沿用，否則計時已取消卻永遠停在「響」。
   */
  resume?(previous: State): State;
  /** 狀態改變時要發出的事件。 */
  events?(prev: State, next: State): { name: string; payload: State }[];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const BEHAVIORS: Record<string, VirtualBehavior> = {
  relay: {
    initial: () => ({ on: false }),
    command: (state, name, args) => (name === 'set' ? { on: args.on === true } : { on: state.on !== true }),
  },
  buzzer: {
    initial: () => ({ on: false }),
    resume: () => ({ on: false }),
    command: (_state, name, args, ctx) => {
      ctx.cancelLater();
      if (name === 'beep') {
        ctx.later(num(args.durationMs) ?? 0, { on: false });
        return { on: true };
      }
      return { on: false };
    },
  },
  switch: {
    initial: () => ({ on: false }),
    input: (_state, values) => (typeof values.on === 'boolean' ? { on: values.on } : '請指定「開」或「關」。'),
    events: (prev, next) => (prev.on === next.on ? [] : [{ name: 'changed', payload: { on: next.on } }]),
  },
  dht22: {
    initial: () => ({ temperature: 25, humidity: 60 }),
    input: (state, values) => ({
      temperature: num(values.temperature) ?? state.temperature,
      humidity: num(values.humidity) ?? state.humidity,
    }),
  },
  analog: {
    initial: () => analogState(2048),
    input: (_state, values) => {
      const ratio = num(values.ratio);
      const raw = num(values.raw);
      // 實體板只讀得到原始值，比例一律由原始值換算；虛擬板照同樣的方式算，兩邊數字才會一致。
      if (ratio !== undefined) return analogState(ratio * 4095);
      if (raw !== undefined) return analogState(raw);
      return '請指定 0 到 1 之間的比例。';
    },
  },
};

function analogState(raw: number): State {
  const rounded = Math.round(raw);
  return { raw: rounded, ratio: Math.round((rounded / 4095) * 10000) / 10000 };
}

/** 哪些元件類型有虛擬行為（測試會確認合約裡的每一種都有）。 */
export const VIRTUAL_TYPES: readonly string[] = Object.keys(BEHAVIORS);

/** 這種元件能不能在虛擬板上模擬外界輸入。 */
export function acceptsVirtualInput(type: string): boolean {
  return BEHAVIORS[type]?.input !== undefined;
}

export interface VirtualTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface VirtualDeviceOptions {
  deviceId: string;
  /** 報到時回報的晶片型號，取自板子定義。 */
  chip: string;
  /** 對外發布 MQTT 訊息。虛擬板不關心訊息怎麼送出去。 */
  publish(topic: string, payload: string, opts: { retain: boolean }): void;
  timers?: VirtualTimers;
}

interface Slot {
  config: ComponentConfig;
  def: ComponentDef;
  behavior: VirtualBehavior;
  state: State;
  timer: unknown;
}

// core 不引入 DOM 或 Node 的型別，這裡只宣告用得到的兩個全域函式。
const host = globalThis as unknown as {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};
const defaultTimers: VirtualTimers = {
  set: (fn, ms) => host.setTimeout(fn, ms),
  clear: (h) => host.clearTimeout(h),
};

/**
 * 一塊照合約運作的虛擬板：收設定與指令、回報狀態與事件，對外行為和實體板相同。
 * 不依賴 Node 或瀏覽器的 API，伺服器（常駐的虛擬板）與網頁（接線畫布的即時預覽）都能用。
 */
export class VirtualDevice {
  private readonly slots = new Map<string, Slot>();
  private readonly timers: VirtualTimers;
  private configVersion = 0;
  private running = false;

  constructor(private readonly opts: VirtualDeviceOptions) {
    this.timers = opts.timers ?? defaultTimers;
  }

  /** 上線並報到。restore 可帶入上次的狀態（伺服器重啟後接續）。 */
  start(config: DeviceConfig, restore: Record<string, unknown> = {}): void {
    this.running = true;
    this.publish('status', undefined, 'online', true);
    this.applyConfig(config, restore);
    this.publish(
      'hello',
      undefined,
      JSON.stringify({
        contractVersion: CONTRACT_VERSION,
        firmware: 'virtual',
        chip: this.opts.chip,
        components: COMPONENTS.map((c) => c.type).filter((t) => t in BEHAVIORS),
        configVersion: this.configVersion,
      }),
      false,
    );
  }

  stop(): void {
    if (!this.running) return;
    this.clearTimers();
    this.publish('status', undefined, 'offline', true);
    this.running = false;
  }

  /** 交給虛擬板一則下行訊息（config 或 cmd）；不是給它的、或內容不合約的一律忽略。 */
  handleMessage(topic: string, payload: string): void {
    if (!this.running) return;
    const parsed = parseTopic(topic);
    if (!parsed || parsed.deviceId !== this.opts.deviceId) return;
    let data: unknown;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    if (parsed.name === 'config' && isValidConfigMessage(data)) {
      // 同一版重複送達時不重新套用，避免狀態被重設。版本號變小也要套用：
      // 平台的資料重建後版本會從頭算，若只接受更大的版本，裝置就永遠收不到新設定。
      if (data.version !== this.configVersion) this.applyConfig(data, this.snapshot(), this.types());
    } else if (parsed.name === 'cmd' && parsed.componentId !== undefined && isValidCommandMessage(data)) {
      const { name, args } = data as { name: string; args: Record<string, unknown> };
      this.runCommand(parsed.componentId, name, args);
    }
  }

  /** 模擬外界變化。成功回傳 undefined，否則回傳白話錯誤訊息。 */
  setInput(componentId: string, values: Record<string, unknown>): string | undefined {
    const slot = this.slots.get(componentId);
    if (!slot) return `這塊板子上沒有「${componentId}」這個元件。`;
    if (!slot.behavior.input) return `${slot.def.title}是由平台控制的元件，不能模擬輸入；請改用指令。`;
    const next = slot.behavior.input(slot.state, values);
    if (typeof next === 'string') return next;
    if (!isValidState(slot.def, next)) return `數值超出${slot.def.title}的合理範圍。`;
    this.setState(slot, next);
    return undefined;
  }

  /** 目前所有元件的狀態。 */
  snapshot(): Record<string, State> {
    return Object.fromEntries([...this.slots].map(([id, s]) => [id, s.state]));
  }

  private types(): Record<string, string> {
    return Object.fromEntries([...this.slots].map(([id, s]) => [id, s.config.type]));
  }

  /** previousTypes：上一份設定中各代號的類型；有提供時，類型不同就不沿用狀態。 */
  private applyConfig(config: DeviceConfig, restore: Record<string, unknown>, previousTypes?: Record<string, string>): void {
    this.clearTimers();
    this.slots.clear();
    this.configVersion = config.version;
    for (const c of config.components) {
      const def = getComponentDef(c.type);
      const behavior = BEHAVIORS[c.type];
      if (!def || !behavior) continue;
      const previous = restore[c.id];
      // 只有同一種元件、且舊狀態仍合格時才沿用（同一個代號可能換過類型）。
      const sameType = previousTypes === undefined || previousTypes[c.id] === c.type;
      const usable = sameType && isValidState(def, previous);
      const state = usable ? (behavior.resume?.(previous as State) ?? (previous as State)) : behavior.initial(c.options);
      const slot: Slot = { config: c, def, behavior, state, timer: undefined };
      this.slots.set(c.id, slot);
      this.publishState(slot);
    }
  }

  private runCommand(componentId: string, name: string, args: Record<string, unknown>): void {
    const slot = this.slots.get(componentId);
    if (!slot || !slot.behavior.command || validateCommand(slot.def, name, args) !== undefined) return;
    const ctx: BehaviorContext = {
      options: slot.config.options,
      cancelLater: () => this.cancelTimer(slot),
      later: (ms, next) => {
        this.cancelTimer(slot);
        slot.timer = this.timers.set(() => {
          slot.timer = undefined;
          if (this.slots.get(componentId) === slot) this.setState(slot, next);
        }, ms);
      },
    };
    this.setState(slot, slot.behavior.command(slot.state, name, args, ctx));
  }

  private setState(slot: Slot, next: State): void {
    const prev = slot.state;
    slot.state = next;
    this.publishState(slot);
    for (const ev of slot.behavior.events?.(prev, next) ?? []) {
      this.publish('event', slot.config.id, JSON.stringify(ev), false);
    }
  }

  private publishState(slot: Slot): void {
    this.publish('state', slot.config.id, JSON.stringify(slot.state), true);
  }

  private publish(name: 'status' | 'hello' | 'state' | 'event', componentId: string | undefined, payload: string, retain: boolean): void {
    const params = componentId === undefined ? { deviceId: this.opts.deviceId } : { deviceId: this.opts.deviceId, componentId };
    this.opts.publish(topicFor(name, params), payload, { retain });
  }

  private cancelTimer(slot: Slot): void {
    if (slot.timer !== undefined) {
      this.timers.clear(slot.timer);
      slot.timer = undefined;
    }
  }

  private clearTimers(): void {
    for (const slot of this.slots.values()) this.cancelTimer(slot);
  }
}
