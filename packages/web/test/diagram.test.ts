import { describe, expect, it } from 'vitest';
import { BOARDS, getBoard, validateDeviceConfig, type ComponentConfig } from '@iot/core';
import { VIEW_WIDTH, WIRE_COLORS, layoutDiagram } from '../src/diagram';

const esp32 = getBoard('esp32-devkitc-38')!;
const cfg = (list: unknown[], board = esp32): ComponentConfig[] => validateDeviceConfig(list, board).components!;
const overlap = (a: { y: number; h: number }, b: { y: number; h: number }) => a.y < b.y + b.h && b.y < a.y + a.h;

describe('layoutDiagram', () => {
  it('每支腳都有位置，左右分列、由上而下', () => {
    const l = layoutDiagram(esp32, []);
    expect(l.pins).toHaveLength(38);
    const left = l.pins.filter((p) => p.pin.side === 'left');
    expect(left.every((p) => p.x === l.board.x)).toBe(true);
    expect(left.map((p) => p.y)).toEqual([...left.map((p) => p.y)].sort((a, b) => a - b));
    expect(l.components).toEqual([]);
    expect(l.wires).toEqual([]);
  });

  it('元件放在訊號腳那一側，並畫出訊號、電源、接地三種線', () => {
    const l = layoutDiagram(esp32, cfg([
      { id: 'lamp', type: 'relay', pins: { signal: 26 } },   // 左側
      { id: 'room', type: 'dht22', pins: { data: 4 } },      // 右側
    ]));
    expect(l.components.find((c) => c.id === 'lamp')!.side).toBe('left');
    expect(l.components.find((c) => c.id === 'room')!.side).toBe('right');
    const lamp = l.wires.filter((w) => w.componentId === 'lamp');
    expect(lamp.map((w) => w.kind).sort()).toEqual(['ground', 'power', 'signal']);
    expect(lamp.find((w) => w.kind === 'power')!.color).toBe(WIRE_COLORS.power_5v);
    expect(lamp.find((w) => w.kind === 'ground')!.color).toBe(WIRE_COLORS.ground);
    expect(l.wires.find((w) => w.componentId === 'room' && w.kind === 'power')!.color).toBe(WIRE_COLORS.power_3v3);
    // 兩個元件的訊號線顏色不同，也不會和電源、接地的顏色相同。
    const signalColors = l.wires.filter((w) => w.kind === 'signal').map((w) => w.color);
    expect(new Set(signalColors).size).toBe(2);
    for (const c of signalColors) expect(Object.values(WIRE_COLORS)).not.toContain(c);
  });

  it('線的兩端分別落在元件接腳與板子腳位上', () => {
    const l = layoutDiagram(esp32, cfg([{ id: 'lamp', type: 'relay', pins: { signal: 26 } }]));
    const box = l.components[0]!;
    const signal = l.wires.find((w) => w.kind === 'signal')!;
    const term = box.terminals.find((t) => t.terminal.kind === 'signal')!;
    const pin = l.pins.find((p) => p.pin.kind === 'gpio' && p.pin.gpio === 26)!;
    expect(signal.path.startsWith(`M${term.x},${term.y} `)).toBe(true);
    expect(signal.path.endsWith(` ${pin.x},${pin.y}`)).toBe(true);
  });

  it('同一側的元件不會重疊，且都在畫面範圍內', () => {
    const many = cfg([
      { id: 'a', type: 'relay', pins: { signal: 25 } },
      { id: 'b', type: 'relay', pins: { signal: 26 } },
      { id: 'c', type: 'relay', pins: { signal: 27 } },
      { id: 'd', type: 'relay', pins: { signal: 14 } },
      { id: 'e', type: 'analog', pins: { signal: 34 } },
      { id: 'f', type: 'analog', pins: { signal: 35 } },
    ]);
    const l = layoutDiagram(esp32, many);
    for (const side of ['left', 'right'] as const) {
      const col = l.components.filter((c) => c.side === side);
      for (let i = 0; i < col.length; i++) for (let j = i + 1; j < col.length; j++) expect(overlap(col[i]!, col[j]!), `${col[i]!.id}/${col[j]!.id}`).toBe(false);
    }
    for (const c of l.components) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(VIEW_WIDTH);
      expect(c.y + c.h).toBeLessThanOrEqual(l.height);
      // 元件不會蓋到板子。
      expect(c.x + c.w <= l.board.x || c.x >= l.board.x + l.board.w).toBe(true);
    }
  });

  it('還沒接訊號線的新元件：有方塊、訊號接腳標為未接、電源線照畫', () => {
    const draft: ComponentConfig = { id: 'new', type: 'relay', pins: {}, options: { activeLow: true } };
    const l = layoutDiagram(esp32, [...cfg([{ id: 'lamp', type: 'relay', pins: { signal: 26 } }]), draft]);
    const box = l.components.find((c) => c.id === 'new')!;
    expect(box.terminals.find((t) => t.terminal.kind === 'signal')!.connected).toBe(false);
    expect(l.wires.filter((w) => w.componentId === 'new').map((w) => w.kind).sort()).toEqual(['ground', 'power']);
    // 排在已接好的元件下面。
    expect(box.y).toBeGreaterThan(l.components.find((c) => c.id === 'lamp')!.y);
  });

  it('每種板子都排得出來，USB 依板子定義畫在上或下', () => {
    for (const board of BOARDS) {
      const l = layoutDiagram(board, []);
      expect(l.pins).toHaveLength(board.pins.length);
      expect(l.height).toBeGreaterThan(l.board.h);
      if (board.usbAt === 'top') expect(l.board.usb.y).toBeLessThan(l.board.y);
      else expect(l.board.usb.y).toBeGreaterThan(l.board.y);
      expect(l.board.usb.y).toBeGreaterThanOrEqual(0);
    }
  });
});
