import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOARDS, COMPONENTS, getBoard, toWokwiDiagram, validateDeviceConfig } from '../src/index.js';

const esp32 = getBoard('esp32-devkitc-38')!;
const cfg = (list: unknown[]) => validateDeviceConfig(list, esp32).components!;

/** firmware/diagram.json 的來源：CI 用它在 Wokwi 上對編譯好的韌體做冒煙測試。 */
export const SAMPLE = [
  { id: 'lamp', type: 'relay', pins: { signal: 26 } },
  { id: 'room', type: 'dht22', pins: { data: 4 } },
  { id: 'door', type: 'switch', pins: { signal: 27 } },
  { id: 'soil', type: 'analog', pins: { signal: 34 } },
  { id: 'bell', type: 'buzzer', pins: { signal: 25 } },
];

describe('toWokwiDiagram', () => {
  it('匯出板子、每個元件與每條線', () => {
    const r = toWokwiDiagram(esp32, cfg(SAMPLE));
    if (!r.ok) throw new Error(r.reason);
    const d = r.diagram;
    expect(d.parts.map((p) => `${p.id}:${p.type}`)).toEqual([
      'esp:board-esp32-devkit-c-v4',
      'lamp:wokwi-relay-module',
      'room:wokwi-dht22',
      'door:wokwi-pushbutton',
      'soil:wokwi-potentiometer',
      'bell:wokwi-buzzer',
    ]);
    const conn = d.connections.map(([from, to, color]) => `${from} -> ${to} (${color})`);
    expect(conn).toContain('esp:TX -> $serialMonitor:RX ()');
    expect(conn).toContain('lamp:IN -> esp:26 (green)');
    expect(conn).toContain('lamp:VCC -> esp:5V (red)');
    // 共用「GND」標示的三支腳，在 Wokwi 上各有名稱；左側那支是 GND.1。
    expect(conn).toContain('lamp:GND -> esp:GND.1 (black)');
    expect(conn).toContain('room:SDA -> esp:4 (green)');
    expect(conn).toContain('room:VCC -> esp:3V3 (red)');
    expect(conn).toContain('door:1.l -> esp:27 (green)');
    expect(conn).toContain('soil:SIG -> esp:34 (green)');
    expect(conn).toContain('bell:2 -> esp:25 (green)');
    // 2 條序列埠 + 繼電器 3 + 溫溼度 3 + 按鈕 2 + 類比 3 + 蜂鳴器 2。
    expect(d.connections).toHaveLength(15);
  });

  it('零件 id 不重複、同一側的零件不重疊', () => {
    const r = toWokwiDiagram(esp32, cfg(SAMPLE));
    if (!r.ok) throw new Error(r.reason);
    const ids = r.diagram.parts.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const spots = r.diagram.parts.map((p) => `${p.left}/${p.top}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('沒有元件時只有板子與序列埠', () => {
    const r = toWokwiDiagram(esp32, []);
    expect(r.ok && r.diagram.parts).toHaveLength(1);
    expect(r.ok && r.diagram.connections).toHaveLength(2);
  });

  it('不支援的板子、還沒接線的元件會說明原因', () => {
    const unsupported = BOARDS.find((b) => !b.wokwi)!;
    const a = toWokwiDiagram(unsupported, []);
    expect(a).toEqual({ ok: false, reason: `「${unsupported.title}」目前還不支援匯出 Wokwi 模擬檔。` });
    const b = toWokwiDiagram(esp32, [{ id: 'new', type: 'relay', pins: {}, options: {} }]);
    expect(b.ok).toBe(false);
    expect(!b.ok && b.reason).toContain('還沒接好線');
  });

  it('合約中的每種元件都有 Wokwi 對應，且對應的接腳確實存在', () => {
    for (const def of COMPONENTS) {
      expect(def.wokwi, def.type).toBeDefined();
      const ids = def.terminals.map((t) => t.id);
      for (const tid of Object.keys(def.wokwi!.terminals)) expect(ids, `${def.type}/${tid}`).toContain(tid);
      // 訊號腳一定要有對應，否則模擬時元件等於沒接。
      for (const t of def.terminals.filter((x) => x.kind === 'signal')) expect(def.wokwi!.terminals[t.id], `${def.type}/${t.id}`).toBeDefined();
    }
  });

  it('firmware/diagram.json 與匯出結果一致（改了接線規則或對應表時要重新產生）', () => {
    const r = toWokwiDiagram(esp32, cfg(SAMPLE));
    if (!r.ok) throw new Error(r.reason);
    const committed = JSON.parse(readFileSync(new URL('../../../firmware/diagram.json', import.meta.url), 'utf8'));
    expect(committed).toEqual(r.diagram);
  });
});
