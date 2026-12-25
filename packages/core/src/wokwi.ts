import { getComponentDef, type BoardDef, type BoardPin } from './catalog.js';
import type { ComponentConfig } from './validate.js';
import { planWiring } from './wiring.js';

export interface WokwiDiagram {
  version: 1;
  author: string;
  editor: 'wokwi';
  parts: { type: string; id: string; top: number; left: number; attrs: Record<string, string> }[];
  connections: [from: string, to: string, color: string, path: string[]][];
  dependencies: Record<string, string>;
}

export type WokwiExport = { ok: true; diagram: WokwiDiagram } | { ok: false; reason: string };

const WIRE_COLOR = { signal: 'green', power: 'red', ground: 'black' } as const;

function boardPinName(board: BoardDef, pin: BoardPin): string {
  return board.wokwi?.pinNames?.[`${pin.side}/${pin.index}`] ?? pin.label;
}

/**
 * 把接線轉成 Wokwi（wokwi.com）的 diagram.json，用來在 Wokwi 上以「真正編譯出來的韌體」模擬。
 * 接線來源和畫面上的接線圖、逐步接線清單是同一個（planWiring），三者一定一致。
 */
export function toWokwiDiagram(
  board: BoardDef,
  components: readonly Pick<ComponentConfig, 'id' | 'type' | 'pins' | 'options'>[],
): WokwiExport {
  if (!board.wokwi) return { ok: false, reason: `「${board.title}」目前還不支援匯出 Wokwi 模擬檔。` };
  const diagram: WokwiDiagram = {
    version: 1,
    author: 'IOT Manager',
    editor: 'wokwi',
    parts: [{ type: board.wokwi.part, id: 'esp', top: 0, left: 0, attrs: {} }],
    // 序列埠接到 Wokwi 的監看視窗，才能看到韌體印出的訊息、送入開通資料。
    connections: [
      ['esp:TX', '$serialMonitor:RX', '', []],
      ['esp:RX', '$serialMonitor:TX', '', []],
    ],
    dependencies: {},
  };
  const wires = planWiring(board, components);
  const perSide = { left: 0, right: 0 };

  for (const c of components) {
    const def = getComponentDef(c.type);
    if (!def?.wokwi) return { ok: false, reason: `元件「${c.id}」的類型（${def?.title ?? c.type}）目前還不支援匯出 Wokwi 模擬檔。` };
    const own = wires.filter((w) => w.componentId === c.id);
    const signal = own.find((w) => w.terminal.kind === 'signal');
    if (!signal?.target) return { ok: false, reason: `元件「${c.id}」還沒接好線，無法匯出。` };
    const side = signal.target.side;
    diagram.parts.push({
      type: def.wokwi.part,
      id: c.id,
      top: perSide[side]++ * 130 - 40,
      left: side === 'left' ? -260 : 260,
      attrs: {},
    });
    for (const w of own) {
      const partPin = def.wokwi.terminals[w.terminal.id];
      // 對應的 Wokwi 零件沒有這支接腳（例如按鈕沒有電源腳）就不畫。
      if (partPin === undefined || !w.target) continue;
      diagram.connections.push([`${c.id}:${partPin}`, `esp:${boardPinName(board, w.target)}`, WIRE_COLOR[w.terminal.kind], []]);
    }
  }
  return { ok: true, diagram };
}
