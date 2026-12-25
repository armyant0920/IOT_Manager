import { describe, expect, it } from 'vitest';
import { BOARDS, COMPONENTS, PIN_FLAGS, findGpio, getBoard, getComponentDef } from '../src/index.js';

describe('目錄', () => {
  it('載入 M1 的板子與元件', () => {
    expect(BOARDS.map((b) => b.id).sort()).toEqual([
      'esp32-c3-devkitm-1',
      'esp32-c3-supermini',
      'esp32-devkit-v1-30',
      'esp32-devkitc-38',
      'esp32-s3-devkitc-1',
    ]);
    expect(COMPONENTS.map((c) => c.type).sort()).toEqual(['analog', 'buzzer', 'dht22', 'relay', 'switch']);
  });

  it('每個旗標都有白話說明', () => {
    for (const def of Object.values(PIN_FLAGS)) {
      expect(def.explain.length).toBeGreaterThan(10);
    }
  });

  it('ESP32 的已知腳位事實', () => {
    for (const id of ['esp32-devkitc-38', 'esp32-devkit-v1-30']) {
      const board = getBoard(id)!;
      for (const g of [34, 35, 36, 39]) {
        const pin = findGpio(board, g)!;
        expect(pin.caps).not.toContain('digital_out');
        expect(pin.caps).not.toContain('pullup');
        expect(pin.flags).toContain('input_only');
      }
      // 30 腳的板子沒有把 GPIO 0 引出來。
      for (const g of [2, 5, 12, 15]) expect(findGpio(board, g)!.flags).toContain('strapping');
      // ADC2 的腳在 WiFi 開啟時不能讀類比值，所以不給 adc 能力。
      for (const g of [4, 13, 14, 25, 26, 27]) expect(findGpio(board, g)!.caps).not.toContain('adc');
      for (const g of [32, 33, 34, 35]) expect(findGpio(board, g)!.caps).toContain('adc');
    }
    const devkitc = getBoard('esp32-devkitc-38')!;
    expect(findGpio(devkitc, 0)!.flags).toContain('strapping');
    expect(findGpio(getBoard('esp32-devkit-v1-30')!, 0)).toBeUndefined();
    for (const g of [6, 7, 8, 9, 10, 11]) expect(findGpio(devkitc, g)!.flags).toContain('flash');
    expect(devkitc.pins.filter((p) => p.side === 'left')).toHaveLength(19);
    expect(getBoard('esp32-devkit-v1-30')!.pins).toHaveLength(30);
  });

  it('S3 與 C3 的已知腳位事實', () => {
    const s3 = getBoard('esp32-s3-devkitc-1')!;
    expect(s3.pins).toHaveLength(44);
    for (const g of [19, 20]) expect(findGpio(s3, g)!.flags).toContain('usb');
    for (const g of [0, 3, 45, 46]) expect(findGpio(s3, g)!.flags).toContain('strapping');
    expect(findGpio(s3, 1)!.caps).toContain('adc');
    expect(findGpio(s3, 11)!.caps).not.toContain('adc');

    for (const id of ['esp32-c3-devkitm-1', 'esp32-c3-supermini']) {
      const c3 = getBoard(id)!;
      for (const g of [2, 8, 9]) expect(findGpio(c3, g)!.flags).toContain('strapping');
      for (const g of [0, 1, 2, 3, 4]) expect(findGpio(c3, g)!.caps).toContain('adc');
      expect(findGpio(c3, 5)!.caps).not.toContain('adc');
    }
    expect(getBoard('esp32-c3-supermini')!.pins).toHaveLength(16);
  });

  it('查不到時回傳 undefined', () => {
    expect(getBoard('nope')).toBeUndefined();
    expect(getComponentDef('nope')).toBeUndefined();
    expect(findGpio(getBoard('esp32-devkitc-38')!, 99)).toBeUndefined();
  });
});
