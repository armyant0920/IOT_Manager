// 歷史圖表的座標計算（純函式）。單一數列、單一座標軸。
import type { HistoryPoint } from '@iot/core';

export const CHART = { width: 320, height: 150, left: 40, right: 10, top: 10, bottom: 22 } as const;

export interface ChartGeometry {
  /** 折線（開關類為階梯線）的 SVG path；沒有資料時為空字串。 */
  path: string;
  /** 每個資料點在圖上的位置，滑過時找最近的一個。 */
  dots: { x: number; y: number; point: HistoryPoint }[];
  /** 縱軸刻度（由下到上）。 */
  yTicks: { y: number; label: string }[];
  yMin: number;
  yMax: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** 把數值範圍擴成好讀的上下界：留一點邊，且上下界不相等。 */
function niceBounds(min: number, max: number): [number, number] {
  if (min === max) {
    const pad = Math.abs(min) < 1 ? 0.5 : Math.abs(min) * 0.1;
    return [min - pad, max + pad];
  }
  const pad = (max - min) * 0.08;
  return [min - pad, max + pad];
}

export function formatValue(value: number, kind: 'number' | 'boolean'): string {
  if (kind === 'boolean') return value >= 0.5 ? '開' : '關';
  const abs = Math.abs(value);
  return abs >= 100 ? value.toFixed(0) : abs >= 1 ? String(Math.round(value * 10) / 10) : String(Math.round(value * 1000) / 1000);
}

export function chartGeometry(points: readonly HistoryPoint[], kind: 'number' | 'boolean', start: number, end: number): ChartGeometry {
  const plotW = CHART.width - CHART.left - CHART.right;
  const plotH = CHART.height - CHART.top - CHART.bottom;
  const [yMin, yMax] =
    kind === 'boolean' ? [0, 1] : points.length === 0 ? [0, 1] : niceBounds(Math.min(...points.map((p) => p.min)), Math.max(...points.map((p) => p.max)));
  const x = (at: number) => round(CHART.left + ((Math.min(Math.max(at, start), end) - start) / Math.max(1, end - start)) * plotW);
  const y = (value: number) => round(CHART.top + (1 - (value - yMin) / (yMax - yMin)) * plotH);

  const dots = points.map((point) => ({ x: x(point.at), y: y(kind === 'boolean' ? (point.value >= 0.5 ? 1 : 0) : point.value), point }));
  let path = '';
  dots.forEach((d, i) => {
    if (i === 0) path = `M${d.x},${d.y}`;
    // 開關只有兩種狀態：先水平走到下一個時間點，再垂直跳過去。
    else path += kind === 'boolean' ? ` H${d.x} V${d.y}` : ` L${d.x},${d.y}`;
  });
  // 最後一個值一直持續到現在。
  const last = dots.at(-1);
  if (last && kind === 'boolean') path += ` H${x(end)}`;

  const yTicks =
    kind === 'boolean'
      ? [{ y: y(0), label: '關' }, { y: y(1), label: '開' }]
      : [yMin, (yMin + yMax) / 2, yMax].map((v) => ({ y: y(v), label: formatValue(v, 'number') }));
  return { path, dots, yTicks, yMin, yMax };
}

/** 找出離指標最近的資料點。 */
export function nearestDot<T extends { x: number }>(dots: readonly T[], x: number): T | undefined {
  let best: T | undefined;
  for (const d of dots) if (!best || Math.abs(d.x - x) < Math.abs(best.x - x)) best = d;
  return best;
}
