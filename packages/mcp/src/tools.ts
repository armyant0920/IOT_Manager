// MCP 工具：讓 AI 助理（Claude 桌面版）操作 IOT Manager。
// 這裡不做任何驗證或權限判斷——全部交給伺服器（與網站走同一套 API），
// 只把結果整理成 AI 容易讀、也容易轉述給使用者的文字。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  COMPONENTS,
  describeRule,
  describeSetup,
  getBoard,
  getComponentDef,
  pinChoices,
  platformGuide,
  suggestComponentId,
  validateDeviceConfig,
  wiringGuide,
  type ComponentConfig,
  type DeviceView,
  type HistoryPoint,
  type Issue,
  type RuleView,
  type RunView,
} from '@iot/core';
import { BridgeError, type ApiClient } from './client.js';

export const SERVER_NAME = 'iot-manager';

const ID = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const RULE_ID = z.string().regex(/^rule-[0-9a-f]{10}$/);
const RULE = z.record(z.string(), z.unknown()).describe('規則內容；格式見 get_guide 的「自動化規則」。');

type Text = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (value: string): Text => ({ content: [{ type: 'text', text: value }] });

/** 把例外轉成給 AI 看的錯誤訊息，而不是讓整個工具呼叫失敗得不明不白。 */
function guard<A>(fn: (args: A) => Promise<string>): (args: A) => Promise<Text> {
  return async (args) => {
    try {
      return text(await fn(args));
    } catch (err) {
      if (err instanceof BridgeError) return { ...text(err.message), isError: true };
      return { ...text(`發生未預期的錯誤：${err instanceof Error ? err.message : String(err)}`), isError: true };
    }
  };
}

const issueLines = (issues: readonly Issue[]) =>
  issues.length === 0 ? '' : `\n\n接線提醒（已儲存，但請轉告使用者）：\n${issues.map((i) => `- ${i.message}`).join('\n')}`;

function pinLabel(device: DeviceView, gpio: number): string {
  const pin = getBoard(device.boardId)?.pins.find((p) => p.kind === 'gpio' && p.gpio === gpio);
  return pin ? `標示「${pin.label}」的腳` : `GPIO ${gpio}`;
}

function describeDevice(device: DeviceView): string {
  const board = getBoard(device.boardId);
  const lines = [
    `# ${device.name}（deviceId：\`${device.id}\`）`,
    `- 板子：${board?.title ?? device.boardId}`,
    `- ${device.runtime === 'virtual' ? '虛擬板（可放心實驗）' : '實體板（指令會讓真的東西動作）'}；${device.online ? '在線' : '離線'}`,
    ...(device.hello && device.runtime === 'real' ? [`- 韌體版本：${device.hello.firmware}`] : []),
    '',
    '## 元件',
  ];
  if (device.config.components.length === 0) lines.push('（還沒有接任何元件。）');
  for (const c of device.config.components) {
    const def = getComponentDef(c.type);
    const pins = Object.values(c.pins).map((gpio) => pinLabel(device, gpio)).join('、');
    const state = device.states[c.id]?.state;
    const label = device.labels[c.id];
    lines.push(`- \`${c.id}\`${label ? `「${label}」` : ''}：${def?.title ?? c.type}，接在${pins}；${state === undefined ? '尚未回報狀態' : `目前 ${JSON.stringify(state)}`}`);
  }
  if (board) {
    const issues = validateDeviceConfig(device.config.components, board, device.labels).issues;
    if (issues.length > 0) lines.push('', '## 接線提醒', ...issues.map((i) => `- ${i.message}`));
  }
  return lines.join('\n');
}

const runLine = (run: RunView) =>
  run.status === 'ok' ? '執行成功。' : run.status === 'failed' ? `執行失敗：${run.detail}` : `略過：${run.detail}`;

export function createMcpServer(api: ApiClient, version = '0.0.0'): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version });
  const device = async (id: string) => (await api.call<{ device: DeviceView }>('GET', `/api/devices/${id}`)).device;
  const devices = async () => (await api.call<{ devices: DeviceView[] }>('GET', '/api/devices')).devices;
  const rules = async () => (await api.call<{ rules: RuleView[]; timeZone: string }>('GET', '/api/rules'));

  // ---------- 了解現況 ----------

  server.registerTool(
    'get_guide',
    { description: 'IOT Manager 的說明：重要觀念、可用的板子與元件類型、規則格式。第一次使用時先呼叫一次。' },
    guard(async () => platformGuide()),
  );

  server.registerTool(
    'get_setup',
    { description: '使用者目前有哪些裝置、元件（含代號與目前狀態）與自動化規則。動手修改前先看這個，取得正確的 deviceId 與 componentId。' },
    guard(async () => {
      const [d, r] = await Promise.all([devices(), rules()]);
      return `${describeSetup(d, r.rules)}\n（定時規則依據的時區：${r.timeZone}）`;
    }),
  );

  server.registerTool(
    'get_device',
    { description: '單一裝置的詳細資料：每個元件接在板子的哪支腳、目前狀態、接線提醒。', inputSchema: { deviceId: ID } },
    guard(async ({ deviceId }: { deviceId: string }) => describeDevice(await device(deviceId))),
  );

  server.registerTool(
    'diagnose',
    { description: '檢查能不能連上 IOT Manager。工具出錯、或使用者問「怎麼沒反應」時使用。' },
    guard(async () => {
      const list = await devices();
      return `已連上 IOT Manager（${api.baseUrl}），連線權杖有效。目前有 ${list.length} 台裝置。`;
    }),
  );

  // ---------- 裝置與元件 ----------

  server.registerTool(
    'create_virtual_device',
    {
      description: '新增一塊虛擬板（不需要硬體，立刻可用）。boardId 見 get_guide 的「板子型號」；使用者沒說是哪種板子時，先問，或用最常見的 esp32-devkitc-38 並告知。',
      inputSchema: { name: z.string().min(1).max(64).describe('給人看的名稱，例如「陽台」'), boardId: z.string().min(1).max(40) },
    },
    guard(async ({ name, boardId }: { name: string; boardId: string }) => {
      const created = (await api.call<{ device: DeviceView }>('POST', '/api/devices', { name, boardId })).device;
      return `已建立虛擬板「${created.name}」，deviceId 是 \`${created.id}\`。接下來可以用 add_component 接上元件。`;
    }),
  );

  server.registerTool(
    'add_component',
    {
      description:
        '在裝置上接一個元件。不指定 pins 時，會自動挑一支完全沒問題的腳。' +
        '完成後請告訴使用者接在哪支腳；要實際接線時用 get_wiring_guide 取得步驟。',
      inputSchema: {
        deviceId: ID,
        type: z.string().describe(`元件類型：${COMPONENTS.map((c) => c.type).join('、')}`),
        name: z.string().max(40).optional().describe('給人看的名稱，例如「水泵」「客廳的燈」'),
        componentId: ID.optional().describe('元件代號；省略時自動產生（例如 relay1）'),
        pins: z.record(z.string(), z.number().int()).optional().describe('角色 → GPIO 編號；通常省略，讓系統自動挑'),
        options: z.record(z.string(), z.unknown()).optional().describe('元件選項；省略時用預設值'),
      },
    },
    guard(async (a: { deviceId: string; type: string; name?: string | undefined; componentId?: string | undefined; pins?: Record<string, number> | undefined; options?: Record<string, unknown> | undefined }) => {
      const d = await device(a.deviceId);
      const def = getComponentDef(a.type);
      const board = getBoard(d.boardId);
      if (!def) throw new BridgeError(`沒有「${a.type}」這種元件。可用的類型：${COMPONENTS.map((c) => `${c.type}（${c.title}）`).join('、')}。`);
      if (!board) throw new BridgeError(`找不到板子「${d.boardId}」的定義。`);

      const pins: Record<string, number> = { ...a.pins };
      const picked: string[] = [];
      for (const role of def.pins) {
        if (pins[role.role] !== undefined) continue;
        const choice = pinChoices(board, d.config.components, { type: def.type, role: role.role, options: a.options ?? {}, pins }, d.labels).find((c) => c.status === 'ok');
        if (!choice) throw new BridgeError(`「${board.title}」上已經沒有適合接${def.title}「${role.title}」的空腳了。請使用者移除不用的元件，或換一塊板子。`);
        pins[role.role] = choice.gpio;
        picked.push(`${role.title} → 標示「${choice.label}」的腳`);
      }
      const component: ComponentConfig = {
        id: a.componentId ?? suggestComponentId(def.type, d.config.components),
        type: def.type,
        pins,
        options: a.options ?? {},
      };
      const labels = a.name ? { ...d.labels, [component.id]: a.name } : undefined;
      const saved = await api.call<{ device: DeviceView; issues: Issue[] }>('PUT', `/api/devices/${d.id}/config`, {
        components: [...d.config.components, component],
        ...(labels ? { labels } : {}),
      });
      const where = Object.values(pins).map((gpio) => pinLabel(saved.device, gpio)).join('、');
      return (
        `已在「${d.name}」接上${def.title}${a.name ? `「${a.name}」` : ''}，componentId 是 \`${component.id}\`，接在${where}` +
        `${picked.length ? '（由系統自動挑選）' : ''}。${d.runtime === 'virtual' ? '這是虛擬板，已經可以操作。' : '這是實體板：設定已送到板子，但使用者要實際把元件接上去才有作用。'}` +
        issueLines(saved.issues)
      );
    }),
  );

  server.registerTool(
    'remove_component',
    { description: '從裝置移除一個元件。提到它的規則會變成無法執行，移除前先確認使用者的意思。', inputSchema: { deviceId: ID, componentId: ID } },
    guard(async ({ deviceId, componentId }: { deviceId: string; componentId: string }) => {
      const d = await device(deviceId);
      if (!d.config.components.some((c) => c.id === componentId)) throw new BridgeError(`「${d.name}」上沒有元件「${componentId}」。`);
      await api.call('PUT', `/api/devices/${d.id}/config`, { components: d.config.components.filter((c) => c.id !== componentId) });
      return `已從「${d.name}」移除 \`${componentId}\`。`;
    }),
  );

  server.registerTool(
    'rename_component',
    { description: '幫元件取（或改）給人看的名稱。', inputSchema: { deviceId: ID, componentId: ID, name: z.string().max(40) } },
    guard(async ({ deviceId, componentId, name }: { deviceId: string; componentId: string; name: string }) => {
      const d = await device(deviceId);
      if (!d.config.components.some((c) => c.id === componentId)) throw new BridgeError(`「${d.name}」上沒有元件「${componentId}」。`);
      await api.call('PUT', `/api/devices/${d.id}/config`, { components: d.config.components, labels: { ...d.labels, [componentId]: name } });
      return `已把 \`${componentId}\` 命名為「${name}」。`;
    }),
  );

  server.registerTool(
    'get_wiring_guide',
    { description: '取得照著做就能接好的逐步接線清單（每條線接到板子的哪支腳、安全提醒）。使用者要實際接線時，把這份清單原樣轉述，不要自己推測腳位。', inputSchema: { deviceId: ID } },
    guard(async ({ deviceId }: { deviceId: string }) => {
      const d = await device(deviceId);
      const board = getBoard(d.boardId);
      if (!board) throw new BridgeError(`找不到板子「${d.boardId}」的定義。`);
      if (d.config.components.length === 0) return `「${d.name}」還沒有設定任何元件，沒有線要接。`;
      const guide = wiringGuide(board, d.config.components, d.labels);
      return [
        `# 「${d.name}」（${board.title}）的接線步驟`,
        '',
        ...guide.before.map((l) => `- ${l}`),
        ...guide.components.flatMap((c) => ['', `## ${c.title}`, ...c.steps.map((s, i) => `${i + 1}. ${s}`), ...c.cautions.map((x) => `> 注意：${x}`)]),
        '',
        ...guide.after.map((l) => `- ${l}`),
      ].join('\n');
    }),
  );

  // ---------- 操作 ----------

  server.registerTool(
    'send_command',
    {
      description: '對元件下指令（例如開關繼電器）。對實體板下指令會讓真的東西動作；使用者沒有明確要求時先確認。指令名稱與參數見 get_guide 的元件類型。',
      inputSchema: { deviceId: ID, componentId: ID, name: z.string().min(1).max(32), args: z.record(z.string(), z.unknown()).optional() },
    },
    guard(async (a: { deviceId: string; componentId: string; name: string; args?: Record<string, unknown> | undefined }) => {
      await api.call('POST', `/api/devices/${a.deviceId}/components/${a.componentId}/commands`, { name: a.name, args: a.args ?? {} });
      // 指令是非同步的：稍等一下再讀狀態，讓回覆能反映結果。
      await new Promise((r) => setTimeout(r, 300));
      const d = await device(a.deviceId);
      const state = d.states[a.componentId]?.state;
      return `指令已送出。\`${a.componentId}\` 目前的狀態：${state === undefined ? '尚未回報' : JSON.stringify(state)}。`;
    }),
  );

  server.registerTool(
    'simulate_input',
    {
      description: '在虛擬板上模擬外界變化，用來測試規則：開關給 { "on": true }，溫溼度給 { "temperature": 31 } 或 { "humidity": 70 }，類比感測器給 { "ratio": 0.2 }。實體板不能用。',
      inputSchema: { deviceId: ID, componentId: ID, values: z.record(z.string(), z.unknown()) },
    },
    guard(async (a: { deviceId: string; componentId: string; values: Record<string, unknown> }) => {
      await api.call('POST', `/api/devices/${a.deviceId}/components/${a.componentId}/simulate`, { values: a.values });
      await new Promise((r) => setTimeout(r, 300));
      const d = await device(a.deviceId);
      return `已模擬。\`${a.componentId}\` 目前的狀態：${JSON.stringify(d.states[a.componentId]?.state)}。若有規則因此觸發，稍後可用 get_setup 查看各元件的狀態。`;
    }),
  );

  server.registerTool(
    'get_history',
    {
      description: '元件某個數值最近一段時間的變化（例如過去 24 小時的溫度）。',
      inputSchema: { deviceId: ID, componentId: ID, field: z.string().describe('例如 temperature、humidity、ratio、on'), hours: z.number().min(0.1).max(720).optional() },
    },
    guard(async (a: { deviceId: string; componentId: string; field: string; hours?: number | undefined }) => {
      const hours = a.hours ?? 24;
      const query = new URLSearchParams({ field: a.field, hours: String(hours) });
      const { points } = await api.call<{ points: HistoryPoint[] }>('GET', `/api/devices/${a.deviceId}/components/${a.componentId}/history?${query}`);
      if (points.length === 0) return `過去 ${hours} 小時沒有 \`${a.componentId}\` 的 ${a.field} 資料。`;
      const values = points.map((p) => p.value);
      const round = (n: number) => Math.round(n * 1000) / 1000;
      // 只給摘要與少量取樣，避免把上百個點塞進對話。
      const step = Math.max(1, Math.ceil(points.length / 12));
      const samples = points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p) => `${new Date(p.at).toISOString().slice(0, 16).replace('T', ' ')}Z：${round(p.value)}`);
      return [
        `\`${a.componentId}\` 的 ${a.field}，過去 ${hours} 小時共 ${points.length} 筆：`,
        `- 最小 ${round(Math.min(...points.map((p) => p.min)))}、最大 ${round(Math.max(...points.map((p) => p.max)))}、平均 ${round(values.reduce((s, v) => s + v, 0) / values.length)}、最新 ${round(values.at(-1)!)}`,
        '- 取樣（UTC 時間）：',
        ...samples.map((s) => `  - ${s}`),
      ].join('\n');
    }),
  );

  // ---------- 規則 ----------

  const savedRule = async (rule: RuleView, verb: string) =>
    `${verb}規則「${rule.name}」（ruleId：\`${rule.id}\`）${rule.enabled ? '' : '，目前是停用的'}。\n它會這樣運作：${describeRule(rule, await devices())}\n請把上面這句話唸給使用者確認。可以用 run_rule 立即執行一次來測試動作。`;

  server.registerTool(
    'create_rule',
    { description: '建立一條自動化規則。先用 get_setup 取得正確的代號。成功後會回傳一句白話描述，請轉述給使用者確認。', inputSchema: { rule: RULE } },
    guard(async ({ rule }: { rule: Record<string, unknown> }) => savedRule((await api.call<{ rule: RuleView }>('POST', '/api/rules', rule)).rule, '已建立')),
  );

  server.registerTool(
    'update_rule',
    { description: '修改一條規則：要提供完整的新內容（不是只給要改的部分）。停用或啟用也是用這個，把 enabled 設成 false 或 true。', inputSchema: { ruleId: RULE_ID, rule: RULE } },
    guard(async ({ ruleId, rule }: { ruleId: string; rule: Record<string, unknown> }) =>
      savedRule((await api.call<{ rule: RuleView }>('PUT', `/api/rules/${ruleId}`, rule)).rule, '已更新'),
    ),
  );

  server.registerTool(
    'delete_rule',
    { description: '刪除一條規則。刪除前先確認使用者的意思；只是暫時不要用的話，改用 update_rule 停用。', inputSchema: { ruleId: RULE_ID } },
    guard(async ({ ruleId }: { ruleId: string }) => {
      await api.call('DELETE', `/api/rules/${ruleId}`);
      return `已刪除規則 \`${ruleId}\`。`;
    }),
  );

  server.registerTool(
    'run_rule',
    { description: '立即執行一條規則的動作一次（不看觸發條件與附加條件），用來測試。含等待的規則會等到全部做完才回覆。動作若牽涉實體板，會讓真的東西動作。', inputSchema: { ruleId: RULE_ID } },
    guard(async ({ ruleId }: { ruleId: string }) => runLine((await api.call<{ run: RunView }>('POST', `/api/rules/${ruleId}/run`)).run)),
  );

  return server;
}
