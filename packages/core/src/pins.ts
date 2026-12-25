import type { BoardDef, GpioPin } from './catalog.js';
import { validateDeviceConfig, type ComponentConfig } from './validate.js';

export interface PinChoice {
  gpio: number;
  /** 板子上印的字。 */
  label: string;
  /** ok＝可放心使用；warning＝可用但有注意事項；error＝不能用。 */
  status: 'ok' | 'warning' | 'error';
  /** status 不是 ok 時的白話原因。 */
  reason?: string;
}

/**
 * 列出某個元件的某支接腳可以接到板子的哪些腳，並標出不能用或要注意的原因。
 * 做法是把每支腳實際代入設定跑一次完整檢查，所以結果一定和存檔時的檢查一致。
 */
export function pinChoices(
  board: BoardDef,
  existing: readonly Pick<ComponentConfig, 'id' | 'type' | 'pins' | 'options'>[],
  candidate: { type: string; role: string; options?: Record<string, unknown>; pins?: Record<string, number> },
  labels: Readonly<Record<string, string>> = {},
): PinChoice[] {
  const probeId = '__probe__';
  return board.pins
    .filter((p): p is GpioPin => p.kind === 'gpio')
    .map((pin) => {
      const trial = [
        ...existing,
        {
          id: probeId,
          type: candidate.type,
          pins: { ...candidate.pins, [candidate.role]: pin.gpio },
          options: candidate.options ?? {},
        },
      ];
      // 只看和這支腳有關的問題；其他接腳還沒選不算。
      const issues = validateDeviceConfig(trial, board, labels).issues.filter(
        (i) => i.componentId === probeId && i.gpio === pin.gpio,
      );
      const worst = issues.find((i) => i.severity === 'error') ?? issues.find((i) => i.severity === 'warning');
      if (!worst) return { gpio: pin.gpio, label: pin.label, status: 'ok' as const };
      // 訊息開頭是「『代號』（類型）的『接腳』接在…的腳。」，選單裡只需要後面的原因。
      const reason = worst.message.replace(/^.*?的腳[。，]/, '').replace(/^但/, '');
      return { gpio: pin.gpio, label: pin.label, status: worst.severity === 'error' ? ('error' as const) : ('warning' as const), reason };
    })
    .sort((a, b) => a.gpio - b.gpio);
}

/** 幫新元件想一個還沒被用掉的代號，例如 relay1、relay2。 */
export function suggestComponentId(type: string, existing: readonly { id: string }[]): string {
  const used = new Set(existing.map((c) => c.id));
  for (let n = 1; ; n++) {
    const id = `${type}${n}`;
    if (!used.has(id)) return id;
  }
}
