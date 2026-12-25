import { randomBytes } from 'node:crypto';
import { desc, eq, lt } from 'drizzle-orm';
import {
  inTimeRange,
  localClock,
  testState,
  validateRule,
  type RuleCondition,
  type RuleDefinition,
  type RuleView,
  type RunView,
} from '@iot/core';
import { schema, type Db } from './db/index.js';
import type { DeviceService } from './devices.js';
import { ApiError, notFound } from './errors.js';
import type { Hub } from './hub.js';
import type { NotificationService } from './notifications.js';

const { rules, ruleRuns } = schema;
const MAX_RUNS_PER_RULE = 200;
const TICK_MS = 15_000;

interface Loaded {
  id: string;
  rule: RuleDefinition;
}

/**
 * 規則的儲存與執行。
 * - 狀態觸發：某個數值「變成」符合條件的那一刻執行一次（邊緣觸發），持續符合不重複。
 * - 定時觸發：每分鐘比對一次伺服器時區的時間。
 * - 動作依序執行；同一條規則還在執行（例如正在等待）時，新的觸發會被略過。
 */
export class RuleEngine {
  /** 狀態觸發的規則上一次判斷的結果；undefined 表示還不知道（剛啟動或剛修改）。 */
  private readonly lastMatch = new Map<string, boolean | undefined>();
  private readonly running = new Set<string>();
  private readonly lastStarted = new Map<string, number>();
  private readonly lastTimeKey = new Map<string, string>();
  /** 執行中的等待，可在停止或規則被刪除、停用時提前結束。 */
  private readonly sleepers = new Map<string, () => void>();
  private unsubscribe: (() => void) | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;

  constructor(
    private readonly db: Db,
    private readonly devices: DeviceService,
    private readonly hub: Hub,
    private readonly notifier: NotificationService,
    readonly timeZone: string,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    for (const { id } of this.load()) this.primeMatch(id);
    this.unsubscribe = this.hub.subscribe((m) => {
      if (m.type === 'component.state') this.onState(m.deviceId, m.componentId);
      else if (m.type === 'component.event') this.onEvent(m.deviceId, m.componentId, m.name);
    });
    this.timer = setInterval(() => this.tick(new Date(this.now())), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.();
    clearInterval(this.timer);
    for (const wake of this.sleepers.values()) wake();
  }

  // ---------- 管理 ----------

  list(): RuleView[] {
    return this.db.select().from(rules).orderBy(rules.createdAt, rules.id).all().map((r) => this.toView(r));
  }

  get(id: string): RuleView {
    return this.toView(this.row(id));
  }

  create(input: unknown): RuleView {
    const rule = this.validated(input);
    const id = `rule-${randomBytes(5).toString('hex')}`;
    const at = this.now();
    this.db.insert(rules).values({ id, definition: JSON.stringify(rule), createdAt: at, updatedAt: at }).run();
    this.afterChange(id);
    return this.get(id);
  }

  update(id: string, input: unknown): RuleView {
    this.row(id);
    const rule = this.validated(input);
    this.db.update(rules).set({ definition: JSON.stringify(rule), updatedAt: this.now() }).where(eq(rules.id, id)).run();
    this.afterChange(id);
    return this.get(id);
  }

  remove(id: string): void {
    this.row(id);
    this.db.delete(rules).where(eq(rules.id, id)).run();
    this.afterChange(id);
  }

  runs(id: string, limit = 20): RunView[] {
    this.row(id);
    return this.db.select().from(ruleRuns).where(eq(ruleRuns.ruleId, id)).orderBy(desc(ruleRuns.id)).limit(limit).all().map(toRun);
  }

  /** 手動執行一次：不看觸發條件、附加條件與冷卻時間，方便測試規則的動作。 */
  async runNow(id: string): Promise<RunView> {
    const rule = JSON.parse(this.row(id).definition) as RuleDefinition;
    if (this.running.has(id)) throw new ApiError(409, 'rule_running', '這條規則正在執行中，請等它結束。');
    return this.execute({ id, rule }, 'manual');
  }

  // ---------- 觸發 ----------

  /** 檢查定時規則。伺服器每 15 秒呼叫一次；同一分鐘內每條規則只會觸發一次。 */
  tick(date: Date): void {
    const clock = localClock(date, this.timeZone);
    const key = `${date.toISOString().slice(0, 10)} ${clock.hhmm}`;
    for (const loaded of this.load()) {
      const t = loaded.rule.trigger;
      if (!loaded.rule.enabled || t.type !== 'time') continue;
      if (t.at !== clock.hhmm || !t.days.includes(clock.day) || this.lastTimeKey.get(loaded.id) === key) continue;
      this.lastTimeKey.set(loaded.id, key);
      void this.fire(loaded, 'time', date);
    }
  }

  private onState(deviceId: string, componentId: string): void {
    for (const loaded of this.load()) {
      const t = loaded.rule.trigger;
      if (t.type !== 'state' || t.deviceId !== deviceId || t.componentId !== componentId) continue;
      const previous = this.lastMatch.get(loaded.id);
      const current = this.evaluateTrigger(loaded.rule);
      this.lastMatch.set(loaded.id, current);
      // 只有「原本不符合 → 現在符合」才觸發；第一次得知狀態時不觸發。
      if (loaded.rule.enabled && previous === false && current === true) void this.fire(loaded, 'state');
    }
  }

  private onEvent(deviceId: string, componentId: string, name: string): void {
    for (const loaded of this.load()) {
      const t = loaded.rule.trigger;
      if (loaded.rule.enabled && t.type === 'event' && t.deviceId === deviceId && t.componentId === componentId && t.name === name) {
        void this.fire(loaded, 'event');
      }
    }
  }

  private async fire(loaded: Loaded, reason: RunView['reason'], date = new Date(this.now())): Promise<void> {
    const { id, rule } = loaded;
    const started = this.lastStarted.get(id);
    // 冷卻中：安靜地略過，不留紀錄（否則數值在門檻附近抖動時會洗版）。
    if (started !== undefined && this.now() - started < rule.cooldownSec * 1000) return;
    if (this.running.has(id)) {
      this.record(id, reason, 'skipped', '上一次還沒執行完。', this.now());
      return;
    }
    const failed = rule.conditions.find((c) => !this.conditionHolds(c, date));
    if (failed) {
      this.record(id, reason, 'skipped', '附加條件不成立。', this.now());
      return;
    }
    await this.execute(loaded, reason).catch(() => {});
  }

  private async execute({ id, rule }: Loaded, reason: RunView['reason']): Promise<RunView> {
    const startedAt = this.now();
    this.running.add(id);
    this.lastStarted.set(id, startedAt);
    let status: RunView['status'] = 'ok';
    let detail = '';
    try {
      for (const [index, action] of rule.actions.entries()) {
        if (this.stopped) throw new Error('伺服器正在關閉，規則中斷。');
        if (action.type === 'delay') {
          const completed = await this.sleep(id, action.seconds * 1000);
          if (!completed) throw new Error('規則在等待期間被修改、停用或刪除，已中斷。');
        } else if (action.type === 'notify') {
          await this.notifier.notify(rule.name, action.message);
        } else {
          try {
            await this.devices.sendCommand(action.deviceId, action.componentId, action.name, action.args);
          } catch (err) {
            throw new Error(`第 ${index + 1} 個動作失敗：${err instanceof Error ? err.message : String(err)}`, { cause: err });
          }
        }
      }
    } catch (err) {
      status = 'failed';
      detail = err instanceof Error ? err.message : String(err);
    } finally {
      this.running.delete(id);
    }
    return this.record(id, reason, status, detail, startedAt);
  }

  /** 等待；回傳 false 表示被提前喚醒（規則被改掉或伺服器關閉）。 */
  private sleep(id: string, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.sleepers.delete(id);
        resolve(true);
      }, ms);
      this.sleepers.set(id, () => {
        clearTimeout(timer);
        this.sleepers.delete(id);
        resolve(false);
      });
    });
  }

  // ---------- 判斷 ----------

  private stateOf(deviceId: string, componentId: string): unknown {
    return this.devices.find(deviceId)?.states[componentId]?.state;
  }

  private evaluateTrigger(rule: RuleDefinition): boolean | undefined {
    const t = rule.trigger;
    return t.type === 'state' ? testState(t, this.stateOf(t.deviceId, t.componentId)) : undefined;
  }

  private conditionHolds(condition: RuleCondition, date: Date): boolean {
    if (condition.type === 'time_between') return inTimeRange(localClock(date, this.timeZone).hhmm, condition.from, condition.to);
    // 還不知道狀態時視為不成立：寧可少做，不要在資訊不足時動作。
    return testState(condition, this.stateOf(condition.deviceId, condition.componentId)) === true;
  }

  // ---------- 內部 ----------

  private validated(input: unknown): RuleDefinition {
    const result = validateRule(input, this.devices.list());
    if (!result.ok) throw new ApiError(422, 'invalid_rule', `規則有問題，尚未儲存：${result.issues.join(' ')}`);
    return result.rule;
  }

  private afterChange(id: string): void {
    // 規則內容變了：正在等待中的執行不該照舊內容繼續做完。
    this.sleepers.get(id)?.();
    this.lastTimeKey.delete(id);
    this.lastStarted.delete(id);
    this.primeMatch(id);
    this.hub.publish({ type: 'rule.changed', ruleId: id, at: this.now() });
  }

  /** 記下狀態觸發的規則「現在」符不符合，之後才能判斷是不是「變成」符合。 */
  private primeMatch(id: string): void {
    const row = this.db.select().from(rules).where(eq(rules.id, id)).get();
    if (!row) {
      this.lastMatch.delete(id);
      return;
    }
    this.lastMatch.set(id, this.evaluateTrigger(JSON.parse(row.definition) as RuleDefinition));
  }

  private load(): Loaded[] {
    return this.db.select().from(rules).all().map((r) => ({ id: r.id, rule: JSON.parse(r.definition) as RuleDefinition }));
  }

  private row(id: string) {
    const row = this.db.select().from(rules).where(eq(rules.id, id)).get();
    if (!row) throw notFound(`規則「${id}」`);
    return row;
  }

  private record(ruleId: string, reason: RunView['reason'], status: RunView['status'], detail: string, startedAt: number): RunView {
    const finishedAt = this.now();
    // 規則可能在執行期間被刪除；這時沒有地方可記，直接回傳結果。
    if (!this.db.select({ id: rules.id }).from(rules).where(eq(rules.id, ruleId)).get()) {
      return { id: 0, reason, status, detail, startedAt, finishedAt };
    }
    const row = this.db.insert(ruleRuns).values({ ruleId, reason, status, detail, startedAt, finishedAt }).returning({ id: ruleRuns.id }).get();
    if (row.id % 50 === 0) this.db.delete(ruleRuns).where(lt(ruleRuns.id, row.id - MAX_RUNS_PER_RULE * 20)).run();
    const run: RunView = { id: row.id, reason, status, detail, startedAt, finishedAt };
    this.hub.publish({ type: 'rule.run', ruleId, run, at: finishedAt });
    return run;
  }

  private toView(row: typeof rules.$inferSelect): RuleView {
    const last = this.db.select().from(ruleRuns).where(eq(ruleRuns.ruleId, row.id)).orderBy(desc(ruleRuns.id)).limit(1).get();
    return { id: row.id, ...(JSON.parse(row.definition) as RuleDefinition), createdAt: row.createdAt, updatedAt: row.updatedAt, lastRun: last ? toRun(last) : null };
  }
}

function toRun(r: typeof ruleRuns.$inferSelect): RunView {
  return { id: r.id, reason: r.reason, status: r.status, detail: r.detail, startedAt: r.startedAt, finishedAt: r.finishedAt };
}
