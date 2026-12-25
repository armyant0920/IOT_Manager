import { reactive } from 'vue';
import type {
  AuthStatus,
  BoardDef,
  CatalogResponse,
  ComponentDef,
  DeviceView,
  FirmwareInfo,
  HistoryPoint,
  Issue,
  LiveMessage,
  NotificationView,
  RuleView,
  RunView,
  Runtime,
  ServerInfo,
} from '@iot/core';
import { ApiFailure, request } from './api';

export type LiveState = 'idle' | 'connecting' | 'open' | 'retrying';

export const state = reactive({
  auth: undefined as AuthStatus | undefined,
  catalog: undefined as CatalogResponse | undefined,
  firmware: undefined as FirmwareInfo | undefined,
  serverInfo: undefined as ServerInfo | undefined,
  devices: [] as DeviceView[],
  devicesLoaded: false,
  rules: [] as RuleView[],
  rulesLoaded: false,
  /** 定時規則依據的時區（伺服器設定）。 */
  timeZone: '',
  notifications: [] as NotificationView[],
  unread: 0,
  live: 'idle' as LiveState,
});

// ---------- 登入 ----------

export async function loadAuth(): Promise<AuthStatus> {
  state.auth = await request<AuthStatus>('GET', '/api/auth/status');
  return state.auth;
}

export async function signIn(mode: 'setup' | 'login', username: string, password: string): Promise<void> {
  await request('POST', `/api/auth/${mode}`, { username, password });
  await loadAuth();
}

export async function signOut(): Promise<void> {
  await request('POST', '/api/auth/logout');
  disconnectLive();
  state.devices = [];
  state.devicesLoaded = false;
  state.rules = [];
  state.rulesLoaded = false;
  state.notifications = [];
  state.unread = 0;
  await loadAuth();
}

// ---------- 目錄 ----------

export async function loadCatalog(): Promise<void> {
  if (!state.catalog) state.catalog = await request<CatalogResponse>('GET', '/api/catalog');
}

export function boardOf(device: DeviceView): BoardDef | undefined {
  return state.catalog?.boards.find((b) => b.id === device.boardId);
}

export function componentDef(type: string): ComponentDef | undefined {
  return state.catalog?.components.find((c) => c.type === type);
}

// ---------- 裝置 ----------

function upsert(device: DeviceView): void {
  const i = state.devices.findIndex((d) => d.id === device.id);
  if (i >= 0) state.devices[i] = device;
  else state.devices.push(device);
}

export function deviceById(id: string): DeviceView | undefined {
  return state.devices.find((d) => d.id === id);
}

export async function loadDevices(): Promise<void> {
  state.devices = (await request<{ devices: DeviceView[] }>('GET', '/api/devices')).devices;
  state.devicesLoaded = true;
}

async function refreshDevice(id: string): Promise<void> {
  try {
    upsert((await request<{ device: DeviceView }>('GET', `/api/devices/${id}`)).device);
  } catch (err) {
    if (err instanceof ApiFailure && err.status === 404) state.devices = state.devices.filter((d) => d.id !== id);
  }
}

export async function createDevice(name: string, boardId: string): Promise<DeviceView> {
  const { device } = await request<{ device: DeviceView }>('POST', '/api/devices', { name, boardId });
  upsert(device);
  return device;
}

export async function deleteDevice(id: string): Promise<void> {
  await request('DELETE', `/api/devices/${id}`);
  state.devices = state.devices.filter((d) => d.id !== id);
}

/**
 * 儲存元件設定；回傳不擋存檔的提醒（警告）。有錯誤時丟出 ApiFailure，其 issues 為問題清單。
 * labels 省略時，伺服器沿用原有的顯示名稱。
 */
export async function saveComponents(id: string, components: unknown[], labels?: Record<string, string>): Promise<Issue[]> {
  const { device, issues } = await request<{ device: DeviceView; issues: Issue[] }>('PUT', `/api/devices/${id}/config`, {
    components,
    ...(labels === undefined ? {} : { labels }),
  });
  upsert(device);
  return issues;
}

/**
 * 切換由誰執行這台裝置。轉為實體時回傳新核發的權杖——只有這一次拿得到，
 * 呼叫端要立刻寫進板子，不要存起來。
 */
export async function setRuntime(id: string, runtime: Runtime, host?: string): Promise<string | undefined> {
  const { device, token } = await request<{ device: DeviceView; token?: string }>('POST', `/api/devices/${id}/runtime`, {
    runtime,
    ...(host === undefined ? {} : { host }),
  });
  upsert(device);
  return token;
}

export async function loadBoardInfo(): Promise<void> {
  const [firmware, serverInfo] = await Promise.all([
    request<FirmwareInfo>('GET', '/api/firmware'),
    request<ServerInfo>('GET', '/api/server-info'),
  ]);
  state.firmware = firmware;
  state.serverInfo = serverInfo;
}

export function sendOta(id: string): Promise<{ version: string }> {
  return request('POST', `/api/devices/${id}/ota`);
}

export function sendCommand(deviceId: string, componentId: string, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return request('POST', `/api/devices/${deviceId}/components/${componentId}/commands`, { name, args });
}

export function simulate(deviceId: string, componentId: string, values: Record<string, unknown>): Promise<unknown> {
  return request('POST', `/api/devices/${deviceId}/components/${componentId}/simulate`, { values });
}

// ---------- 規則 ----------

export async function loadRules(): Promise<void> {
  const res = await request<{ rules: RuleView[]; timeZone: string }>('GET', '/api/rules');
  state.rules = res.rules;
  state.timeZone = res.timeZone;
  state.rulesLoaded = true;
}

export function ruleById(id: string): RuleView | undefined {
  return state.rules.find((r) => r.id === id);
}

function upsertRule(rule: RuleView): void {
  const i = state.rules.findIndex((r) => r.id === rule.id);
  if (i >= 0) state.rules[i] = rule;
  else state.rules.push(rule);
}

/** 新增（id 為 undefined）或修改規則。不合格時丟出 ApiFailure，訊息為白話說明。 */
export async function saveRule(id: string | undefined, definition: unknown): Promise<RuleView> {
  const { rule } = await request<{ rule: RuleView }>(id ? 'PUT' : 'POST', id ? `/api/rules/${id}` : '/api/rules', definition);
  upsertRule(rule);
  return rule;
}

export async function deleteRule(id: string): Promise<void> {
  await request('DELETE', `/api/rules/${id}`);
  state.rules = state.rules.filter((r) => r.id !== id);
}

export async function runRule(id: string): Promise<RunView> {
  return (await request<{ run: RunView }>('POST', `/api/rules/${id}/run`)).run;
}

// ---------- 通知 ----------

export async function loadNotifications(): Promise<void> {
  const res = await request<{ notifications: NotificationView[]; unread: number }>('GET', '/api/notifications');
  state.notifications = res.notifications;
  state.unread = res.unread;
}

export async function markNotificationsRead(): Promise<void> {
  await request('POST', '/api/notifications/read');
  for (const n of state.notifications) n.read = true;
  state.unread = 0;
}

// ---------- 歷史 ----------

export async function loadHistory(deviceId: string, componentId: string, field: string, hours: number): Promise<HistoryPoint[]> {
  const query = new URLSearchParams({ field, hours: String(hours) });
  return (await request<{ points: HistoryPoint[] }>('GET', `/api/devices/${deviceId}/components/${componentId}/history?${query}`)).points;
}

// ---------- 即時推播 ----------

/** 套用一則推播訊息。獨立成函式以便測試。 */
export function applyLive(message: LiveMessage): void {
  if (message.type === 'device.deleted') {
    state.devices = state.devices.filter((d) => d.id !== message.deviceId);
    return;
  }
  if (message.type === 'notification') {
    state.notifications.unshift(message.notification);
    state.unread += 1;
    return;
  }
  if (message.type === 'rule.run') {
    const rule = ruleById(message.ruleId);
    if (rule) rule.lastRun = message.run;
    return;
  }
  if (message.type === 'rule.changed') {
    // 規則可能是在另一支手機上改的；整批重抓最簡單也最不會錯。
    if (state.rulesLoaded) void loadRules().catch(() => {});
    return;
  }
  if (message.type === 'device.updated') {
    void refreshDevice(message.deviceId);
    return;
  }
  const device = deviceById(message.deviceId);
  if (!device) return;
  if (message.type === 'device.online') {
    device.online = message.online;
    device.lastSeenAt = message.at;
  } else if (message.type === 'device.hello') {
    device.hello = message.hello;
  } else if (message.type === 'component.state') {
    device.states[message.componentId] = { state: message.state, updatedAt: message.at };
  }
}

let socket: WebSocket | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 500;
let wanted = false;

export function connectLive(): void {
  wanted = true;
  if (socket) return;
  state.live = state.live === 'retrying' ? 'retrying' : 'connecting';
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`;
  const ws = new WebSocket(url);
  socket = ws;
  ws.onopen = () => {
    const wasRetry = state.live === 'retrying';
    state.live = 'open';
    retryDelay = 500;
    // 斷線期間可能漏掉訊息，重連後整批重抓。
    if (wasRetry) {
      void loadDevices().catch(() => {});
      void loadNotifications().catch(() => {});
      if (state.rulesLoaded) void loadRules().catch(() => {});
    }
  };
  ws.onmessage = (ev) => {
    try {
      applyLive(JSON.parse(String(ev.data)) as LiveMessage);
    } catch {
      // 忽略看不懂的訊息。
    }
  };
  ws.onclose = () => {
    if (socket === ws) socket = undefined;
    if (!wanted) return;
    state.live = 'retrying';
    retryTimer = setTimeout(connectLive, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 10_000);
  };
}

export function disconnectLive(): void {
  wanted = false;
  clearTimeout(retryTimer);
  socket?.close();
  socket = undefined;
  state.live = 'idle';
}
