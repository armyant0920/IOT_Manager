import { randomUUID } from 'node:crypto';
import { desc, eq, lt, sql } from 'drizzle-orm';
import {
  getBoard,
  getComponentDef,
  isValidEvent,
  isValidId,
  isValidState,
  parseEventMessage,
  parseHello,
  topicFor,
  validateCommand,
  validateDeviceConfig,
  type ComponentConfig,
  type DeviceConfig,
  type DeviceView,
  type EventView,
  type HelloMessage,
  type Issue,
  type Runtime,
} from '@iot/core';
import { schema, type Db } from './db/index.js';
import { ApiError, notFound } from './errors.js';
import type { Hub } from './hub.js';
import { hashToken, newDeviceId, newToken, tokenMatches } from './secrets.js';

const { devices, componentStates, events } = schema;

export type { DeviceView, EventView, Runtime };

/** 對 MQTT 的最小需求，讓裝置邏輯不直接依賴 broker 實作。 */
export interface Transport {
  publish(topic: string, payload: string, opts: { retain: boolean; qos: 0 | 1 }): Promise<void>;
  disconnect(deviceId: string): void;
  /** 訂閱主題（可含萬用字元），供平台內部的虛擬板接收下行訊息。 */
  subscribe(filter: string, handler: (topic: string, payload: string) => void): Promise<void>;
}

type DeviceRow = typeof devices.$inferSelect;

/** events 表只保留最近這麼多筆；歷史資料與圖表在 M6 另行設計。 */
const MAX_EVENTS = 5000;
const MAX_LABEL_LENGTH = 40;

export class DeviceService {
  private transport: Transport | undefined;

  constructor(
    private readonly db: Db,
    private readonly hub: Hub,
    private readonly now: () => number = Date.now,
  ) {}

  /** 伺服器啟動時呼叫：重設在線狀態，並把每台裝置的設定重新發布成保留訊息。 */
  async attach(transport: Transport): Promise<void> {
    this.transport = transport;
    this.db.update(devices).set({ online: false }).run();
    for (const row of this.db.select().from(devices).all()) {
      await this.publishConfig(row);
    }
  }

  // ---------- 查詢 ----------

  list(): DeviceView[] {
    return this.db.select().from(devices).orderBy(devices.createdAt, devices.id).all().map((r) => this.toView(r));
  }

  get(id: string): DeviceView {
    return this.toView(this.row(id));
  }

  listEvents(id: string, limit: number): EventView[] {
    this.row(id);
    return this.db
      .select()
      .from(events)
      .where(eq(events.deviceId, id))
      .orderBy(desc(events.id))
      .limit(limit)
      .all()
      .map((e) => ({
        id: e.id,
        componentId: e.componentId,
        name: e.name,
        payload: JSON.parse(e.payload) as unknown,
        createdAt: e.createdAt,
      }));
  }

  /** 不存在時回傳 undefined（不丟錯），給內部流程使用。 */
  find(id: string): DeviceView | undefined {
    const row = this.db.select().from(devices).where(eq(devices.id, id)).get();
    return row ? this.toView(row) : undefined;
  }

  // ---------- 管理 ----------

  async create(input: { name: string; boardId: string; id?: string | undefined }): Promise<DeviceView> {
    const id = input.id ?? newDeviceId();
    if (!isValidId(id)) {
      throw new ApiError(422, 'invalid_id', '裝置代號只能用英文、數字、底線和連字號，最長 32 個字。');
    }
    if (!getBoard(input.boardId)) throw new ApiError(422, 'unknown_board', `沒有「${input.boardId}」這種板子。`);
    if (this.db.select({ id: devices.id }).from(devices).where(eq(devices.id, id)).get()) {
      throw new ApiError(409, 'duplicate_id', `裝置代號「${id}」已經有人用了。`);
    }
    const now = this.now();
    this.db
      .insert(devices)
      .values({
        id,
        name: input.name,
        boardId: input.boardId,
        // 新裝置一律從虛擬板開始，之後再「轉為實體」。
        runtime: 'virtual',
        components: '[]',
        configVersion: 1,
        online: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const row = this.row(id);
    await this.publishConfig(row);
    this.hub.publish({ type: 'device.updated', deviceId: id, at: now });
    // 重新讀取：虛擬板在上面的通知中已經啟動，回傳的資料要反映它已在線。
    return this.get(id);
  }

  async update(id: string, patch: { name?: string | undefined; boardId?: string | undefined }): Promise<{ device: DeviceView; issues: Issue[] }> {
    const row = this.row(id);
    let issues: Issue[] = [];
    if (patch.boardId !== undefined && patch.boardId !== row.boardId) {
      const board = getBoard(patch.boardId);
      if (!board) throw new ApiError(422, 'unknown_board', `沒有「${patch.boardId}」這種板子。`);
      // 換板子型號後，原本的接線不一定還成立，必須重新檢查。
      const check = validateDeviceConfig(JSON.parse(row.components), board, JSON.parse(row.labels) as Record<string, string>);
      if (!check.ok) {
        throw new ApiError(422, 'invalid_config', `目前的接線不能直接搬到「${board.title}」，請先調整。`, check.issues);
      }
      issues = check.issues;
    }
    const now = this.now();
    this.db
      .update(devices)
      .set({ name: patch.name ?? row.name, boardId: patch.boardId ?? row.boardId, updatedAt: now })
      .where(eq(devices.id, id))
      .run();
    this.hub.publish({ type: 'device.updated', deviceId: id, at: now });
    return { device: this.get(id), issues };
  }

  async remove(id: string): Promise<void> {
    this.row(id);
    this.db.delete(devices).where(eq(devices.id, id)).run();
    this.transport?.disconnect(id);
    // 清掉 broker 上的保留訊息，避免同名的新裝置收到舊設定。
    await this.transport?.publish(topicFor('config', { deviceId: id }), '', { retain: true, qos: 1 });
    this.hub.publish({ type: 'device.deleted', deviceId: id, at: this.now() });
  }

  /**
   * 儲存元件設定。labels 省略時沿用原有的顯示名稱；不論如何，已移除元件的名稱都會清掉。
   */
  async setConfig(id: string, components: unknown, labels?: Record<string, unknown>): Promise<{ device: DeviceView; issues: Issue[] }> {
    const row = this.row(id);
    const board = getBoard(row.boardId);
    if (!board) throw new ApiError(500, 'unknown_board', `裝置使用的板子「${row.boardId}」已不在目錄中。`);
    const storedLabels = JSON.parse(row.labels) as Record<string, unknown>;
    const named: Record<string, string> = {};
    for (const [cid, label] of Object.entries(labels ?? storedLabels)) if (typeof label === 'string' && label.trim() !== '') named[cid] = label.trim();
    const check = validateDeviceConfig(components, board, named);
    if (!check.ok || !check.components) {
      throw new ApiError(422, 'invalid_config', '設定有問題，尚未儲存。', check.issues);
    }
    const now = this.now();
    const kept = new Set(check.components.map((c) => c.id));
    const nextLabels: Record<string, string> = {};
    for (const [cid, label] of Object.entries(labels ?? storedLabels)) {
      const text = typeof label === 'string' ? label.trim() : '';
      if (text.length > MAX_LABEL_LENGTH) {
        throw new ApiError(422, 'invalid_label', `名稱最長 ${MAX_LABEL_LENGTH} 個字。`);
      }
      if (kept.has(cid) && text !== '') nextLabels[cid] = text;
    }
    this.db.transaction((tx) => {
      tx.update(devices)
        .set({
          components: JSON.stringify(check.components),
          labels: JSON.stringify(nextLabels),
          configVersion: row.configVersion + 1,
          updatedAt: now,
        })
        .where(eq(devices.id, id))
        .run();
      // 已移除的元件，其最後狀態也一併清掉。
      for (const s of tx.select().from(componentStates).where(eq(componentStates.deviceId, id)).all()) {
        if (!kept.has(s.componentId)) {
          tx.delete(componentStates)
            .where(sql`${componentStates.deviceId} = ${id} and ${componentStates.componentId} = ${s.componentId}`)
            .run();
        }
      }
    });
    await this.publishConfig(this.row(id));
    this.hub.publish({ type: 'device.updated', deviceId: id, at: now });
    return { device: this.get(id), issues: check.issues };
  }

  /**
   * 切換由誰執行這台裝置。轉為實體時核發新權杖（只回傳這一次）；
   * 轉回虛擬時作廢權杖並中斷實體板的連線。設定與狀態不變；
   * 報到資料描述的是上一個執行者，換人執行時清掉。
   */
  setRuntime(id: string, runtime: Runtime, serverHost?: string): { device: DeviceView; token?: string } {
    const row = this.row(id);
    const now = this.now();
    if (runtime === 'real') {
      const token = newToken();
      this.db
        .update(devices)
        .set({
          runtime,
          tokenHash: hashToken(token),
          serverHost: serverHost ?? row.serverHost,
          hello: row.runtime === 'real' ? row.hello : null,
          updatedAt: now,
        })
        .where(eq(devices.id, id))
        .run();
      // 權杖換新後，用舊權杖連著的板子必須斷線重連。
      if (row.runtime === 'real') this.transport?.disconnect(id);
      this.hub.publish({ type: 'device.updated', deviceId: id, at: now });
      return { device: this.get(id), token };
    }
    this.db
      .update(devices)
      .set({ runtime, tokenHash: null, serverHost: null, hello: row.runtime === 'virtual' ? row.hello : null, updatedAt: now })
      .where(eq(devices.id, id))
      .run();
    this.transport?.disconnect(id);
    this.hub.publish({ type: 'device.updated', deviceId: id, at: now });
    return { device: this.get(id) };
  }

  async sendCommand(id: string, componentId: string, name: string, args: unknown): Promise<{ commandId: string }> {
    const row = this.row(id);
    const component = this.components(row).find((c) => c.id === componentId);
    if (!component) throw notFound(`元件「${componentId}」`);
    const def = getComponentDef(component.type);
    if (!def) throw new ApiError(500, 'unknown_type', `元件類型「${component.type}」已不在目錄中。`);
    const problem = validateCommand(def, name, args);
    if (problem) throw new ApiError(422, 'invalid_command', problem);
    if (!row.online || !this.transport) {
      throw new ApiError(409, 'device_offline', `「${row.name}」目前不在線上，指令沒有送出。`);
    }
    const commandId = randomUUID();
    await this.transport.publish(
      topicFor('cmd', { deviceId: id, componentId }),
      JSON.stringify({ id: commandId, name, args }),
      { retain: false, qos: 1 },
    );
    return { commandId };
  }

  /** 叫實體板下載並換上新韌體。板子只接受來自它開通時那台伺服器的網址。 */
  async sendOta(id: string, firmware: { version: string; chips: Record<string, { sha256: string }> } | undefined, httpPort: number, fallbackHost: string | undefined): Promise<{ version: string }> {
    const row = this.row(id);
    if (!firmware) throw new ApiError(409, 'no_firmware', '這台伺服器上沒有韌體檔，無法更新。');
    if (row.runtime !== 'real') throw new ApiError(409, 'not_real', `「${row.name}」是虛擬板，沒有韌體可以更新。`);
    if (!row.online || !this.transport) throw new ApiError(409, 'device_offline', `「${row.name}」目前不在線上，無法更新。`);
    const hello = row.hello ? (JSON.parse(row.hello) as HelloMessage) : undefined;
    if (!hello) throw new ApiError(409, 'no_hello', `「${row.name}」還沒有回報它的韌體版本，請稍後再試。`);
    if (hello.firmware === firmware.version) throw new ApiError(409, 'up_to_date', `「${row.name}」已經是最新版（${firmware.version}）。`);
    const build = Object.hasOwn(firmware.chips, hello.chip) ? firmware.chips[hello.chip] : undefined;
    if (!build) throw new ApiError(409, 'unsupported_chip', `沒有適用於這塊板子（${hello.chip}）的韌體檔。`);
    const host = row.serverHost ?? fallbackHost;
    if (!host) {
      throw new ApiError(409, 'unknown_host', '不知道這塊板子是用哪個位址連到伺服器的，無法產生下載網址。請重新開通一次這塊板子。');
    }
    await this.transport.publish(
      topicFor('ota', { deviceId: id }),
      JSON.stringify({ url: `http://${host}:${httpPort}/firmware/${hello.chip}/firmware.bin`, sha256: build.sha256, version: firmware.version }),
      { retain: false, qos: 1 },
    );
    return { version: firmware.version };
  }

  // ---------- 來自 MQTT ----------

  /** 驗證實體板的連線帳密：帳號是裝置代號，密碼是核發的權杖。 */
  authenticate(deviceId: string, token: string): boolean {
    const row = this.db.select().from(devices).where(eq(devices.id, deviceId)).get();
    return row !== undefined && row.runtime === 'real' && row.tokenHash !== null && tokenMatches(token, row.tokenHash);
  }

  /** 實體板的連線中斷。裝置若已轉回虛擬，在線狀態由虛擬板負責，這裡不動。 */
  handleDisconnect(deviceId: string): void {
    const row = this.db.select().from(devices).where(eq(devices.id, deviceId)).get();
    if (row?.runtime === 'real') this.setOnline(deviceId, false);
  }

  setOnline(deviceId: string, online: boolean): void {
    const row = this.db.select().from(devices).where(eq(devices.id, deviceId)).get();
    if (!row) return;
    const now = this.now();
    this.db.update(devices).set({ online, lastSeenAt: now }).where(eq(devices.id, deviceId)).run();
    if (row.online !== online) this.hub.publish({ type: 'device.online', deviceId, online, at: now });
  }

  handleHello(deviceId: string, data: unknown): boolean {
    const hello = parseHello(data);
    if (!hello || !this.touch(deviceId)) return false;
    this.db.update(devices).set({ hello: JSON.stringify(hello) }).where(eq(devices.id, deviceId)).run();
    this.hub.publish({ type: 'device.hello', deviceId, hello, at: this.now() });
    return true;
  }

  handleState(deviceId: string, componentId: string, data: unknown): boolean {
    const def = this.componentDef(deviceId, componentId);
    if (!def || !isValidState(def, data)) return false;
    const now = this.now();
    const state = JSON.stringify(data);
    this.db
      .insert(componentStates)
      .values({ deviceId, componentId, state, updatedAt: now })
      .onConflictDoUpdate({ target: [componentStates.deviceId, componentStates.componentId], set: { state, updatedAt: now } })
      .run();
    this.touch(deviceId);
    this.hub.publish({ type: 'component.state', deviceId, componentId, state: data, at: now });
    return true;
  }

  handleEvent(deviceId: string, componentId: string, data: unknown): boolean {
    const def = this.componentDef(deviceId, componentId);
    const message = parseEventMessage(data);
    if (!def || !message || !isValidEvent(def, message.name, message.payload)) return false;
    const now = this.now();
    const inserted = this.db
      .insert(events)
      .values({ deviceId, componentId, name: message.name, payload: JSON.stringify(message.payload), createdAt: now })
      .returning({ id: events.id })
      .get();
    if (inserted.id % 100 === 0) this.db.delete(events).where(lt(events.id, inserted.id - MAX_EVENTS)).run();
    this.touch(deviceId);
    this.hub.publish({ type: 'component.event', deviceId, componentId, name: message.name, payload: message.payload, at: now });
    return true;
  }

  // ---------- 內部 ----------

  private row(id: string): DeviceRow {
    const row = this.db.select().from(devices).where(eq(devices.id, id)).get();
    if (!row) throw notFound(`裝置「${id}」`);
    return row;
  }

  private components(row: DeviceRow): ComponentConfig[] {
    return JSON.parse(row.components) as ComponentConfig[];
  }

  private componentDef(deviceId: string, componentId: string) {
    const row = this.db.select().from(devices).where(eq(devices.id, deviceId)).get();
    const component = row ? this.components(row).find((c) => c.id === componentId) : undefined;
    return component ? getComponentDef(component.type) : undefined;
  }

  private touch(deviceId: string): boolean {
    return this.db.update(devices).set({ lastSeenAt: this.now() }).where(eq(devices.id, deviceId)).run().changes > 0;
  }

  private async publishConfig(row: DeviceRow): Promise<void> {
    const config: DeviceConfig = { version: row.configVersion, components: this.components(row) };
    await this.transport?.publish(topicFor('config', { deviceId: row.id }), JSON.stringify(config), { retain: true, qos: 1 });
  }

  private toView(row: DeviceRow): DeviceView {
    const states: DeviceView['states'] = {};
    for (const s of this.db.select().from(componentStates).where(eq(componentStates.deviceId, row.id)).all()) {
      states[s.componentId] = { state: JSON.parse(s.state) as unknown, updatedAt: s.updatedAt };
    }
    return {
      id: row.id,
      name: row.name,
      boardId: row.boardId,
      runtime: row.runtime,
      hasToken: row.tokenHash !== null,
      serverHost: row.serverHost,
      online: row.online,
      lastSeenAt: row.lastSeenAt,
      config: { version: row.configVersion, components: this.components(row) },
      labels: JSON.parse(row.labels) as Record<string, string>,
      hello: row.hello ? (JSON.parse(row.hello) as HelloMessage) : null,
      states,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
