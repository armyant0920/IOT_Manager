// 接線圖的版面計算：純函式，輸入板子與元件，輸出每個圖形的座標。
// 版面是自動排的——元件靠在它的訊號腳那一側、盡量對齊那支腳，使用者不需要自己擺位置。
import { getComponentDef, planWiring, terminalsOf, type BoardDef, type BoardPin, type ComponentConfig, type TerminalDef } from '@iot/core';

export const VIEW_WIDTH = 380;
const BOARD_X = 132;
const BOARD_W = 116;
const ROW = 22;
const BOARD_TOP = 34;
const BOARD_PAD = 8;
const BOX_W = 104;
const BOX_HEAD = 36;
const TERM_ROW = 18;
const BOX_GAP = 8;
const USB_H = 14;

export interface PinShape {
  pin: BoardPin;
  /** 接線點（板子邊緣）。 */
  x: number;
  y: number;
  /** 可點擊範圍。 */
  hit: { x: number; y: number; w: number; h: number };
  labelX: number;
  anchor: 'start' | 'end';
}

export interface TerminalShape {
  terminal: TerminalDef;
  x: number;
  y: number;
  connected: boolean;
}

export interface ComponentShape {
  id: string;
  type: string;
  title: string;
  side: 'left' | 'right';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  terminals: TerminalShape[];
}

export interface WireShape {
  componentId: string;
  terminalId: string;
  kind: TerminalDef['kind'];
  path: string;
  color: string;
}

export interface DiagramLayout {
  width: number;
  height: number;
  board: { x: number; y: number; w: number; h: number; usb: { x: number; y: number; w: number; h: number } };
  pins: PinShape[];
  components: ComponentShape[];
  wires: WireShape[];
}

/** 訊號線的顏色，依元件輪流使用；刻意避開電源的紅、橘與接地的深灰。 */
const SIGNAL_COLORS = ['#1f6feb', '#1a8a4a', '#7a4fd0', '#0b8f96', '#b5179e', '#5f6b00'];
export const WIRE_COLORS = { power_5v: '#d62828', power_3v3: '#e07b00', ground: '#5c6370' } as const;

export function layoutDiagram(board: BoardDef, components: readonly ComponentConfig[]): DiagramLayout {
  const rows = Math.max(...(['left', 'right'] as const).map((s) => board.pins.filter((p) => p.side === s).length));
  const boardH = rows * ROW + BOARD_PAD * 2;
  const usbAtTop = board.usbAt === 'top';
  const boardY = BOARD_TOP;
  const pinY = (index: number) => boardY + BOARD_PAD + index * ROW + ROW / 2;

  const pins: PinShape[] = board.pins.map((pin) => {
    const left = pin.side === 'left';
    return {
      pin,
      x: left ? BOARD_X : BOARD_X + BOARD_W,
      y: pinY(pin.index),
      hit: { x: left ? BOARD_X - 10 : BOARD_X + BOARD_W / 2, y: pinY(pin.index) - ROW / 2, w: BOARD_W / 2 + 10, h: ROW },
      labelX: left ? BOARD_X + 16 : BOARD_X + BOARD_W - 16,
      anchor: left ? 'start' : 'end',
    };
  });
  const shapeOf = new Map(pins.map((s) => [s.pin, s]));

  const wires = planWiring(board, components);
  const drafts = components.map((c, order) => {
    const def = getComponentDef(c.type);
    const own = wires.filter((w) => w.componentId === c.id);
    const anchor = own.find((w) => w.terminal.kind === 'signal' && w.target)?.target;
    const terminals = def ? terminalsOf(def, c.options) : [];
    return {
      c,
      order,
      own,
      title: def?.title ?? c.type,
      side: (anchor?.side ?? 'left') as 'left' | 'right',
      // 還沒接線的新元件排在最下面，不擋到已接好的。
      wantY: anchor ? pinY(anchor.index) : Number.MAX_SAFE_INTEGER,
      h: BOX_HEAD + terminals.length * TERM_ROW + 6,
      terminals,
    };
  });

  const shapes: ComponentShape[] = [];
  const wireShapes: WireShape[] = [];
  for (const side of ['left', 'right'] as const) {
    let cursor = 4;
    const column = drafts.filter((d) => d.side === side).sort((a, b) => a.wantY - b.wantY || a.order - b.order);
    for (const d of column) {
      const x = side === 'left' ? 4 : VIEW_WIDTH - 4 - BOX_W;
      const y = Math.max(cursor, d.wantY === Number.MAX_SAFE_INTEGER ? cursor : d.wantY - d.h / 2);
      cursor = y + d.h + BOX_GAP;
      const color = SIGNAL_COLORS[d.order % SIGNAL_COLORS.length]!;
      const edgeX = side === 'left' ? x + BOX_W : x;
      const terminals = d.terminals.map((terminal, i) => {
        const wire = d.own.find((w) => w.terminal === terminal);
        const ty = y + BOX_HEAD + i * TERM_ROW + TERM_ROW / 2;
        const target = wire?.target ? shapeOf.get(wire.target) : undefined;
        if (target) {
          const mid = (edgeX + target.x) / 2;
          const wireColor =
            terminal.kind === 'signal' ? color : terminal.kind === 'ground' ? WIRE_COLORS.ground : WIRE_COLORS[target.pin.kind === 'power_5v' ? 'power_5v' : 'power_3v3'];
          wireShapes.push({
            componentId: d.c.id,
            terminalId: terminal.id,
            kind: terminal.kind,
            path: `M${edgeX},${ty} C${mid},${ty} ${mid},${target.y} ${target.x},${target.y}`,
            color: wireColor,
          });
        }
        return { terminal, x: edgeX, y: ty, connected: target !== undefined };
      });
      shapes.push({ id: d.c.id, type: d.c.type, title: d.title, side, x, y, w: BOX_W, h: d.h, color, terminals });
    }
  }

  const bottom = Math.max(boardY + boardH + (usbAtTop ? 0 : USB_H), ...shapes.map((s) => s.y + s.h));
  return {
    width: VIEW_WIDTH,
    height: bottom + 8,
    board: {
      x: BOARD_X,
      y: boardY,
      w: BOARD_W,
      h: boardH,
      usb: { x: BOARD_X + BOARD_W / 2 - 16, y: usbAtTop ? boardY - USB_H + 4 : boardY + boardH - 4, w: 32, h: USB_H },
    },
    pins,
    components: shapes,
    wires: wireShapes,
  };
}
