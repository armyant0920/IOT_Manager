import { describe, expect, it } from 'vitest';
import {
  BOARDS,
  COMPONENTS,
  checkWire,
  describePin,
  findGpio,
  getBoard,
  getComponentDef,
  pinChoices,
  pinPosition,
  planWiring,
  terminalsOf,
  validateDeviceConfig,
  wiringGuide,
  type BoardPin,
  type TerminalDef,
} from '../src/index.js';

const esp32 = getBoard('esp32-devkitc-38')!;
const relay = getComponentDef('relay')!;
const pinOfKind = (board = esp32, kind: BoardPin['kind']) => board.pins.find((p) => p.kind === kind)!;
const terminal = (type: string, id: string): TerminalDef => getComponentDef(type)!.terminals.find((t) => t.id === id)!;

const SET = [
  { id: 'lamp', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } },
  { id: 'room', type: 'dht22', pins: { data: 4 }, options: { intervalSec: 60 } },
  { id: 'door', type: 'switch', pins: { signal: 27 }, options: { pullup: true, inverted: true, debounceMs: 50 } },
];

describe('terminalsOf', () => {
  it('依選項決定有哪些接腳', () => {
    const sw = getComponentDef('switch')!;
    expect(terminalsOf(sw, { pullup: true }).map((t) => t.id)).toEqual(['sig', 'gnd']);
    expect(terminalsOf(sw, { pullup: false }).map((t) => t.id)).toEqual(['sig', 'gnd', 'vcc']);
    expect(terminalsOf(relay, {}).map((t) => t.id)).toEqual(['vcc', 'gnd', 'in']);
  });
});

describe('planWiring', () => {
  it('訊號線接到設定的腳，電源線接到正確電壓，接地線接到 GND', () => {
    const wires = planWiring(esp32, SET);
    const of = (cid: string, tid: string) => wires.find((w) => w.componentId === cid && w.terminal.id === tid)!.target!;
    expect(of('lamp', 'in')).toBe(findGpio(esp32, 26));
    expect(of('lamp', 'vcc').kind).toBe('power_5v');
    expect(of('lamp', 'gnd').kind).toBe('ground');
    expect(of('room', 'out')).toBe(findGpio(esp32, 4));
    expect(of('room', 'vcc').kind).toBe('power_3v3');
    expect(of('door', 'sig')).toBe(findGpio(esp32, 27));
    expect(wires).toHaveLength(3 + 3 + 2);
  });

  it('電源與接地優先挑和訊號腳同一側、距離最近的腳', () => {
    // GPIO 26 在左側 index 9；左側的 GND 在 index 13，5V 在 index 18。
    const wires = planWiring(esp32, [SET[0]!]);
    const gnd = wires.find((w) => w.terminal.kind === 'ground')!.target!;
    expect(gnd).toMatchObject({ side: 'left', index: 13 });
    // GPIO 4 在右側；右側有三支 GND，應挑最近的那支。
    const right = planWiring(esp32, [SET[1]!]).find((w) => w.terminal.kind === 'ground')!.target!;
    expect(right.side).toBe('right');
    expect(right.index).toBe(6);
  });

  it('還沒指定腳位的訊號線沒有目標，但電源線照樣規劃', () => {
    const wires = planWiring(esp32, [{ id: 'new', type: 'relay', pins: {}, options: {} }]);
    expect(wires.find((w) => w.terminal.kind === 'signal')!.target).toBeUndefined();
    expect(wires.find((w) => w.terminal.kind === 'power')!.target!.kind).toBe('power_5v');
  });

  it('每種板子、每種元件：自動規劃的電源與接地線都通過 checkWire', () => {
    for (const board of BOARDS) {
      for (const def of COMPONENTS) {
        for (const options of [{}, { pullup: false }]) {
          const wires = planWiring(board, [{ id: 'x', type: def.type, pins: {}, options }]);
          for (const w of wires.filter((x) => x.terminal.kind !== 'signal')) {
            expect(w.target, `${board.id}/${def.type}/${w.terminal.id}`).toBeDefined();
            expect(checkWire(w.terminal, w.target!), `${board.id}/${def.type}/${w.terminal.id}`).toBeUndefined();
          }
        }
      }
    }
  });
});

// PLAN 第 5 節「接線防呆」的規則，逐條對目錄內每種板子驗證。
describe('接線防呆規則（每種板子都跑）', () => {
  for (const board of BOARDS) {
    describe(board.title, () => {
      const gpios = board.pins.filter((p) => p.kind === 'gpio');

      it('腳位能力：只能輸入的腳不能接繼電器；開機設定腳給警告；不能讀類比的腳不能接類比感測器', () => {
        for (const pin of gpios) {
          const r = validateDeviceConfig([{ id: 'x', type: 'relay', pins: { signal: pin.gpio } }], board);
          if (!pin.caps.includes('digital_out')) expect(r.ok, `GPIO${pin.gpio}`).toBe(false);
          else if (pin.flags.includes('strapping')) {
            expect(r.ok, `GPIO${pin.gpio}`).toBe(true);
            expect(r.issues.some((i) => i.severity === 'warning' && i.message.includes('開機')), `GPIO${pin.gpio}`).toBe(true);
          }
          const a = validateDeviceConfig([{ id: 'x', type: 'analog', pins: { signal: pin.gpio } }], board);
          expect(a.ok, `analog GPIO${pin.gpio}`).toBe(pin.caps.includes('adc'));
          if (pin.flags.includes('adc2')) expect(a.issues[0]!.message).toContain('WiFi');
        }
      });

      it('電壓：訊號線不能接到 5V 或 3.3V 電源腳，並說明原因', () => {
        const signal = terminal('relay', 'in');
        expect(checkWire(signal, pinOfKind(board, 'power_5v'))).toContain('3.3V');
        expect(checkWire(signal, pinOfKind(board, 'power_5v'))).toContain('燒壞');
        expect(checkWire(signal, pinOfKind(board, 'power_3v3'))).toContain('電源腳');
        expect(checkWire(signal, pinOfKind(board, 'ground'))).toContain('GND');
        expect(checkWire(signal, gpios[0]!)).toBeUndefined();
      });

      it('電壓：3.3V 的感測器不能接 5V 供電；5V 的繼電器不能接 3.3V', () => {
        for (const type of ['dht22', 'analog']) {
          const vcc = terminal(type, 'vcc');
          expect(checkWire(vcc, pinOfKind(board, 'power_3v3')), type).toBeUndefined();
          expect(checkWire(vcc, pinOfKind(board, 'power_5v')), type).toContain('3.3V');
        }
        expect(checkWire(terminal('relay', 'vcc'), pinOfKind(board, 'power_5v'))).toBeUndefined();
        expect(checkWire(terminal('relay', 'vcc'), pinOfKind(board, 'power_3v3'))).toContain('5V');
        expect(board.logicVoltage).toBe(3.3);
      });

      it('供電：電源線不能接到訊號腳或 GND；接地線只能接 GND', () => {
        const vcc = terminal('relay', 'vcc');
        expect(checkWire(vcc, gpios[0]!)).toContain('電源腳');
        expect(checkWire(vcc, pinOfKind(board, 'ground'))).toContain('短路');
        const gnd = terminal('relay', 'gnd');
        expect(checkWire(gnd, pinOfKind(board, 'ground'))).toBeUndefined();
        expect(checkWire(gnd, pinOfKind(board, 'power_5v'))).toContain('短路');
        expect(checkWire(gnd, gpios[0]!)).toContain('GND');
      });

      it('衝突：同一支腳不能接兩個元件', () => {
        const free = pinChoices(board, [], { type: 'relay', role: 'signal' }).find((c) => c.status === 'ok')!;
        const existing = [{ id: 'a', type: 'relay', pins: { signal: free.gpio }, options: {} }];
        const again = pinChoices(board, existing, { type: 'relay', role: 'signal' }).find((c) => c.gpio === free.gpio)!;
        expect(again.status).toBe('error');
        expect(again.reason).toContain('「a」');
      });

      it('每種元件都能產生完整的接線步驟', () => {
        for (const def of COMPONENTS) {
          const role = def.pins[0]!.role;
          const ok = pinChoices(board, [], { type: def.type, role }).find((c) => c.status === 'ok')!;
          const guide = wiringGuide(board, [{ id: 'x', type: def.type, pins: { [role]: ok.gpio }, options: {} }]);
          const steps = guide.components[0]!.steps;
          expect(steps.length, def.type).toBe(terminalsOf(def, {}).length);
          for (const s of steps) expect(s, def.type).toMatch(/接到板子上標示「.+」的腳（[左右]邊由上往下數第 \d+ 支）。$/);
        }
      });
    });
  }
});

describe('負載提醒', () => {
  it('繼電器的注意事項說明：耗電的東西不能直接接在板子的腳上、不要碰市電', () => {
    const text = relay.cautions.join('');
    expect(text).toContain('不能直接接在板子的腳上');
    expect(text).toContain('市電');
  });
});

describe('pinPosition 與 describePin', () => {
  it('說出腳在哪一邊第幾支，方向依 USB 位置', () => {
    expect(pinPosition(esp32, findGpio(esp32, 26)!)).toBe('USB 孔朝下擺放時，左邊由上往下數第 10 支');
    const mini = getBoard('esp32-c3-supermini')!;
    expect(pinPosition(mini, findGpio(mini, 5)!)).toBe('USB 孔朝上擺放時，左邊由上往下數第 1 支');
  });

  it('訊號腳：能力、注意事項、誰在用', () => {
    const d = describePin(esp32, findGpio(esp32, 26)!, SET);
    expect(d.title).toBe('標示「26」的腳');
    expect(d.lines.join('')).toContain('控制繼電器');
    expect(d.usedBy).toEqual(['lamp']);
    const strapping = describePin(esp32, findGpio(esp32, 12)!, []);
    expect(strapping.warnings.join('')).toContain('開機時這支腳必須是低電位');
    expect(describePin(esp32, findGpio(esp32, 6)!, []).lines).toEqual(['這支腳不能接任何元件。']);
    expect(describePin(esp32, findGpio(esp32, 34)!, []).warnings.join('')).toContain('只能讀取訊號');
  });

  it('電源與接地腳：說明用途，並列出共用它的元件', () => {
    const gnd = planWiring(esp32, SET).find((w) => w.componentId === 'lamp' && w.terminal.kind === 'ground')!.target!;
    const d = describePin(esp32, gnd, SET);
    expect(d.lines[0]).toContain('接地');
    expect(d.usedBy).toContain('lamp');
    expect(describePin(esp32, pinOfKind(esp32, 'power_5v'), []).lines[0]).toContain('5V');
  });
});

describe('wiringGuide', () => {
  it('包含事前提醒、每個元件的步驟與注意事項、事後檢查，並使用顯示名稱', () => {
    const guide = wiringGuide(esp32, SET, { lamp: '客廳的燈' });
    expect(guide.before[0]).toContain('USB 線拔掉');
    expect(guide.before[1]).toContain('USB 孔朝下');
    expect(guide.components.map((c) => c.title)).toEqual(['客廳的燈（繼電器）', 'room（溫溼度感測器 DHT22）', 'door（開關／按鈕）']);
    expect(guide.components[0]!.steps).toEqual([
      '把「客廳的燈」上標示 VCC 的腳，接到板子上標示「5V」的腳（左邊由上往下數第 19 支）。',
      '把「客廳的燈」上標示 GND 的腳，接到板子上標示「GND」的腳（左邊由上往下數第 14 支）。',
      '把「客廳的燈」上標示 IN 的腳，接到板子上標示「26」的腳（左邊由上往下數第 10 支）。',
    ]);
    expect(guide.components[0]!.cautions.length).toBeGreaterThan(0);
    expect(guide.after.join('')).toContain('再插上 USB');
  });

  it('尚未接線的訊號腳會明講', () => {
    const guide = wiringGuide(esp32, [{ id: 'new', type: 'relay', pins: {}, options: {} }]);
    expect(guide.components[0]!.steps.at(-1)).toContain('還沒決定');
  });
});
