import {
  PIN_FLAGS,
  findGpio,
  getComponentDef,
  type BoardDef,
  type BoardPin,
  type ComponentDef,
  type PinCapability,
  type TerminalDef,
} from './catalog.js';
import type { ComponentConfig } from './validate.js';

type ComponentLike = Pick<ComponentConfig, 'id' | 'type' | 'pins' | 'options'>;

/** 元件在目前的選項下，實際需要接線的接腳。 */
export function terminalsOf(def: ComponentDef, options: Record<string, unknown>): TerminalDef[] {
  return def.terminals.filter((t) => !t.when || options[t.when.option] === t.when.equals);
}

export interface Wire {
  componentId: string;
  terminal: TerminalDef;
  /** 這條線接到板子的哪支腳；訊號線尚未指定腳位時為 undefined。 */
  target: BoardPin | undefined;
}

const KIND_TITLE: Record<BoardPin['kind'], string> = {
  gpio: '訊號腳',
  power_3v3: '3.3V 電源腳',
  power_5v: '5V 電源腳',
  ground: '接地腳（GND）',
  reset: '重置腳',
};

/** 在板子上找最近的某種腳：優先同一側，再看距離。 */
function nearest(board: BoardDef, kinds: readonly BoardPin['kind'][], near: BoardPin | undefined): BoardPin | undefined {
  for (const kind of kinds) {
    const candidates = board.pins.filter((p) => p.kind === kind);
    if (candidates.length === 0) continue;
    if (!near) return candidates[0];
    const cost = (p: BoardPin) => (p.side === near.side ? 0 : 1000) + Math.abs(p.index - near.index);
    return candidates.reduce((best, p) => (cost(p) < cost(best) ? p : best));
  }
  return undefined;
}

/**
 * 算出每個元件的每支接腳要接到板子的哪裡。
 * 訊號線依設定的腳位；電源與接地線自動挑最近的合適腳位——使用者不需要（也不會）接錯電壓。
 */
export function planWiring(board: BoardDef, components: readonly ComponentLike[]): Wire[] {
  const wires: Wire[] = [];
  for (const c of components) {
    const def = getComponentDef(c.type);
    if (!def) continue;
    const terminals = terminalsOf(def, c.options);
    const signalPins = terminals
      .filter((t) => t.kind === 'signal' && t.role !== undefined)
      .map((t) => {
        const gpio = c.pins[t.role!];
        return gpio === undefined ? undefined : findGpio(board, gpio);
      });
    const anchor = signalPins.find((p) => p !== undefined);
    terminals.forEach((terminal) => {
      let target: BoardPin | undefined;
      if (terminal.kind === 'signal') {
        const gpio = terminal.role === undefined ? undefined : c.pins[terminal.role];
        target = gpio === undefined ? undefined : findGpio(board, gpio);
      } else if (terminal.kind === 'power') {
        target = nearest(board, terminal.accepts ?? [], anchor);
      } else {
        target = nearest(board, ['ground'], anchor);
      }
      wires.push({ componentId: c.id, terminal, target });
    });
  }
  return wires;
}

/**
 * 這支接腳能不能接到板子的這支腳——只看「腳的種類」是否相符，並用白話解釋為什麼不行。
 * 可以時回傳 undefined。訊號線接到訊號腳之後的細部檢查（能力、衝突…）由 pinChoices 負責。
 */
export function checkWire(terminal: TerminalDef, pin: BoardPin): string | undefined {
  if (terminal.kind === 'signal') {
    if (pin.kind === 'gpio') return undefined;
    if (pin.kind === 'power_5v') {
      return '這是 5V 電源腳，不是訊號腳。板子的訊號只能承受 3.3V，把訊號線和 5V 接在一起可能燒壞零件或板子。請選一支有數字標示的訊號腳。';
    }
    if (pin.kind === 'power_3v3') return '這是 3.3V 電源腳，永遠有電，板子沒辦法透過它讀取或控制任何東西。請選一支有數字標示的訊號腳。';
    if (pin.kind === 'ground') return '這是接地腳（GND），永遠是 0V，板子沒辦法透過它讀取或控制任何東西。請選一支有數字標示的訊號腳。';
    return '這是重置腳，拉低會讓板子重新開機，不能當訊號腳用。';
  }
  if (terminal.kind === 'power') {
    const accepts = terminal.accepts ?? [];
    if ((accepts as string[]).includes(pin.kind)) return undefined;
    if (pin.kind === 'power_3v3' || pin.kind === 'power_5v') return terminal.note ?? `這個元件的電源要接${accepts.map((k) => KIND_TITLE[k]).join('或')}。`;
    if (pin.kind === 'ground') return '電源線（正極）不能接到接地腳，這樣元件不會有電；若同時又接了電源會造成短路。';
    return `電源線要接到板子的電源腳（${accepts.map((k) => KIND_TITLE[k]).join('或')}）。訊號腳供不了元件需要的電，硬接可能燒壞那支腳。`;
  }
  if (pin.kind === 'ground') return undefined;
  if (pin.kind === 'power_3v3' || pin.kind === 'power_5v') return '接地線不能接到電源腳，這樣會短路，可能燒壞元件或板子。請接到標示 GND 的腳。';
  return '接地線要接到板子上標示 GND 的腳，元件才能形成完整的迴路。';
}

/** 用人看得懂的方式說出一支腳在板子上的位置。 */
export function pinPosition(board: BoardDef, pin: BoardPin): string {
  const side = pin.side === 'left' ? '左' : '右';
  return `USB 孔朝${board.usbAt === 'bottom' ? '下' : '上'}擺放時，${side}邊由上往下數第 ${pin.index + 1} 支`;
}

const CAPABILITY_TEXT: Record<PinCapability, string> = {
  digital_in: '可以讀取「開／關」訊號（按鈕、開關、感應模組）',
  digital_out: '可以輸出「開／關」訊號（控制繼電器、LED）',
  adc: '可以讀取類比電壓（土壤溼度、光線等感測器）',
  pwm: '可以輸出可調頻率或強弱的訊號（蜂鳴器、調光）',
  dac: '可以輸出類比電壓',
  pullup: '有內建上拉電阻（接按鈕不必外加電阻）',
};

export interface PinDescription {
  title: string;
  position: string;
  /** 這支腳是什麼、能做什麼。 */
  lines: string[];
  /** 需要注意的事項。 */
  warnings: string[];
  /** 目前接在這支腳上的元件代號。 */
  usedBy: string[];
}

/** 給「點一下腳位看說明」用。 */
export function describePin(board: BoardDef, pin: BoardPin, components: readonly ComponentLike[]): PinDescription {
  const usedBy = planWiring(board, components)
    .filter((w) => w.target === pin)
    .map((w) => w.componentId)
    .filter((id, i, all) => all.indexOf(id) === i);
  const base = { title: `標示「${pin.label}」的腳`, position: pinPosition(board, pin), usedBy };
  if (pin.kind !== 'gpio') {
    const text: Record<Exclude<BoardPin['kind'], 'gpio'>, string> = {
      power_3v3: '3.3V 電源輸出。給感測器等小零件供電用。',
      power_5v: '5V 電源。板子插著 USB 時，這支腳會有 5V，可供繼電器模組等需要 5V 的零件使用。',
      ground: '接地（GND）。每個元件都要有一條線接到 GND，可以多個元件共用同一支。',
      reset: '重置腳。接到 GND 會讓板子重新開機，一般不需要接線。',
    };
    return { ...base, lines: [text[pin.kind]], warnings: [] };
  }
  const lines = pin.caps.length === 0 ? ['這支腳不能接任何元件。'] : pin.caps.map((c) => CAPABILITY_TEXT[c]);
  const warnings = pin.flags.flatMap((f) => {
    const def = PIN_FLAGS[f];
    return def ? [`${def.title}：${def.explain}`] : [];
  });
  if (pin.note) warnings.push(pin.note);
  return { ...base, lines, warnings };
}

export interface WiringGuide {
  /** 動手前的共通提醒。 */
  before: string[];
  components: {
    componentId: string;
    /** 例如「客廳的燈（繼電器）」。 */
    title: string;
    steps: string[];
    cautions: string[];
  }[];
  /** 全部接好之後要做的事。 */
  after: string[];
}

/** 產生照著做就能接好的逐步清單。labels 為元件代號 → 顯示名稱。 */
export function wiringGuide(
  board: BoardDef,
  components: readonly ComponentLike[],
  labels: Readonly<Record<string, string>> = {},
): WiringGuide {
  const wires = planWiring(board, components);
  return {
    before: [
      '接線前先把板子的 USB 線拔掉，全部接完、檢查過再插電。',
      `把板子擺成 USB 孔朝${board.usbAt === 'bottom' ? '下' : '上'}，下面說的「左邊」「右邊」「第幾支」都以這個方向為準。`,
    ],
    components: components.flatMap((c) => {
      const def = getComponentDef(c.type);
      if (!def) return [];
      const name = labels[c.id] ?? c.id;
      const steps = wires
        .filter((w) => w.componentId === c.id)
        .map((w) => {
          const from = `把「${name}」上標示 ${w.terminal.title} 的腳`;
          if (!w.target) return `${from}：還沒決定要接到板子的哪一支腳。`;
          return `${from}，接到板子上標示「${w.target.label}」的腳（${pinPosition(board, w.target).replace(/^.*?時，/, '')}）。`;
        });
      return [{ componentId: c.id, title: `${name}（${def.title}）`, steps, cautions: def.cautions }];
    }),
    after: [
      '對照上面的清單再檢查一次，特別是每個元件的電源和 GND 有沒有接反。',
      '確認沒有任何裸露的金屬線互相碰到，再插上 USB。',
    ],
  };
}
