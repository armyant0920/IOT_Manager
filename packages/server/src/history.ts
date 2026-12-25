import { and, eq, gte, lt } from 'drizzle-orm';
import type { HistoryPoint } from '@iot/core';
import { schema, type Db } from './db/index.js';
import type { Hub } from './hub.js';

const { history } = schema;

/** 數值沒變時，至少隔這麼久才再記一筆（讓圖表看得出「這段時間一直是這個值」）。 */
const KEEPALIVE_MS = 5 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * 把元件回報的數值與開關狀態記成歷史，供圖表使用。
 * 只記數字與布林欄位；值沒變就不重複記，避免資料庫被定時回報塞滿。
 */
export class HistoryService {
  private readonly last = new Map<string, { value: number; at: number }>();
  private unsubscribe: (() => void) | undefined;
  private pruneTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly db: Db,
    private readonly hub: Hub,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    this.prune();
    this.unsubscribe = this.hub.subscribe((m) => {
      if (m.type === 'component.state') this.record(m.deviceId, m.componentId, m.state, m.at);
    });
    this.pruneTimer = setInterval(() => this.prune(), PRUNE_EVERY_MS);
    this.pruneTimer.unref();
  }

  stop(): void {
    this.unsubscribe?.();
    clearInterval(this.pruneTimer);
  }

  record(deviceId: string, componentId: string, state: unknown, at: number): void {
    if (typeof state !== 'object' || state === null) return;
    for (const [field, raw] of Object.entries(state)) {
      const value = typeof raw === 'boolean' ? (raw ? 1 : 0) : typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
      if (value === undefined) continue;
      const key = `${deviceId}/${componentId}/${field}`;
      const previous = this.last.get(key);
      if (previous && previous.value === value && at - previous.at < KEEPALIVE_MS) continue;
      this.last.set(key, { value, at });
      this.db.insert(history).values({ deviceId, componentId, field, value, at }).run();
    }
  }

  /** 取出一段時間的資料。超過 buckets 筆時才壓縮成 buckets 個點（每個點是該區段的平均、最小、最大）。 */
  query(deviceId: string, componentId: string, field: string, hours: number, buckets = 120): HistoryPoint[] {
    const end = this.now();
    const start = end - hours * 60 * 60 * 1000;
    const rows = this.db
      .select({ value: history.value, at: history.at })
      .from(history)
      .where(and(eq(history.deviceId, deviceId), eq(history.componentId, componentId), eq(history.field, field), gte(history.at, start)))
      .orderBy(history.at)
      .all();
    // 筆數不多就原樣回傳：短時間內的變化（例如水泵開了兩秒又關）不該被平均掉。
    if (rows.length <= buckets) return rows.map((r) => ({ at: r.at, value: r.value, min: r.value, max: r.value }));
    const width = (end - start) / buckets;
    const grouped = new Map<number, { sum: number; n: number; min: number; max: number }>();
    for (const r of rows) {
      const index = Math.min(buckets - 1, Math.floor((r.at - start) / width));
      const g = grouped.get(index);
      if (g) {
        g.sum += r.value;
        g.n += 1;
        g.min = Math.min(g.min, r.value);
        g.max = Math.max(g.max, r.value);
      } else {
        grouped.set(index, { sum: r.value, n: 1, min: r.value, max: r.value });
      }
    }
    return [...grouped.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([index, g]) => ({ at: Math.round(start + index * width), value: g.sum / g.n, min: g.min, max: g.max }));
  }

  prune(): void {
    this.db.delete(history).where(lt(history.at, this.now() - RETENTION_MS)).run();
  }
}
