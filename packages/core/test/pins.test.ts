import { describe, expect, it } from 'vitest';
import { BOARDS, COMPONENTS, getBoard, pinChoices, suggestComponentId, validateDeviceConfig } from '../src/index.js';

const esp32 = getBoard('esp32-devkitc-38')!;
const byGpio = (choices: ReturnType<typeof pinChoices>, gpio: number) => choices.find((c) => c.gpio === gpio)!;

describe('pinChoices', () => {
  it('繼電器：一般腳可用、只能輸入的腳不行、開機設定腳給警告', () => {
    const choices = pinChoices(esp32, [], { type: 'relay', role: 'signal' });
    expect(byGpio(choices, 26)).toEqual({ gpio: 26, label: '26', status: 'ok' });
    expect(byGpio(choices, 34).status).toBe('error');
    expect(byGpio(choices, 34).reason).toContain('只能讀取訊號');
    expect(byGpio(choices, 34).reason).not.toContain('__probe__');
    expect(byGpio(choices, 12).status).toBe('warning');
    expect(byGpio(choices, 6).status).toBe('error');
  });

  it('已被其他元件用掉的腳不能再選，並說出是誰用的', () => {
    const existing = [{ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: {} }];
    const c = byGpio(pinChoices(esp32, existing, { type: 'relay', role: 'signal' }), 26);
    expect(c.status).toBe('error');
    expect(c.reason).toContain('「lamp」');
    // 原因單獨顯示時要是完整的句子，不以連接詞開頭。
    expect(c.reason!.startsWith('這支腳已經被')).toBe(true);
  });

  it('有顯示名稱時，用名稱稱呼占用這支腳的元件', () => {
    const existing = [{ id: 'lamp', type: 'relay', pins: { signal: 26 }, options: {} }];
    const c = byGpio(pinChoices(esp32, existing, { type: 'relay', role: 'signal' }, { lamp: '客廳的燈' }), 26);
    expect(c.reason).toContain('「客廳的燈」');
    expect(c.reason).not.toContain('lamp');
  });

  it('選項會影響結果：開關用內建上拉時，沒有上拉的腳不能選', () => {
    const withPullup = pinChoices(esp32, [], { type: 'switch', role: 'signal', options: { pullup: true } });
    const without = pinChoices(esp32, [], { type: 'switch', role: 'signal', options: { pullup: false } });
    expect(byGpio(withPullup, 35).status).toBe('error');
    expect(byGpio(without, 35).status).toBe('ok');
  });

  it('結果與完整檢查一致（每種板子、每種元件、每支腳）', () => {
    for (const board of BOARDS) {
      for (const def of COMPONENTS) {
        const role = def.pins[0]!.role;
        for (const choice of pinChoices(board, [], { type: def.type, role })) {
          const full = validateDeviceConfig([{ id: 'x', type: def.type, pins: { [role]: choice.gpio } }], board);
          const expected = !full.ok ? 'error' : full.issues.length > 0 ? 'warning' : 'ok';
          expect(choice.status, `${board.id}/${def.type}/GPIO${choice.gpio}`).toBe(expected);
        }
      }
    }
  });

  it('依 GPIO 編號排序，且只列 GPIO 腳', () => {
    const choices = pinChoices(esp32, [], { type: 'relay', role: 'signal' });
    expect(choices.map((c) => c.gpio)).toEqual([...choices.map((c) => c.gpio)].sort((a, b) => a - b));
    expect(choices).toHaveLength(esp32.pins.filter((p) => p.kind === 'gpio').length);
  });
});

describe('suggestComponentId', () => {
  it('挑第一個沒用過的編號', () => {
    expect(suggestComponentId('relay', [])).toBe('relay1');
    expect(suggestComponentId('relay', [{ id: 'relay1' }, { id: 'relay3' }])).toBe('relay2');
  });
});
