// 給 AI 助理看的平台說明：概念、可用的板子與元件、規則格式。
// 內容全部由合約與規則格式產生，所以新增元件或板子後不必另外維護這份說明。
import { BOARDS, COMPONENTS, getComponentDef } from './catalog.js';
import { RULE_LIMITS, describeRule, stateFields, validateRule, type RuleDefinition, type RuleDevice } from './rules.js';

export interface GuideDevice extends RuleDevice {
  boardId: string;
  runtime: 'virtual' | 'real';
  online: boolean;
  states?: Record<string, { state: unknown }>;
}

const RULE_EXAMPLE = {
  name: '土太乾就澆水',
  trigger: { type: 'state', deviceId: '<裝置代號>', componentId: '<土壤感測器的代號>', field: 'ratio', op: 'lt', value: 0.3 },
  conditions: [{ type: 'time_between', from: '06:00', to: '20:00' }],
  actions: [
    { type: 'command', deviceId: '<裝置代號>', componentId: '<水泵的代號>', name: 'set', args: { on: true } },
    { type: 'delay', seconds: 10 },
    { type: 'command', deviceId: '<裝置代號>', componentId: '<水泵的代號>', name: 'set', args: { on: false } },
    { type: 'notify', message: '已經幫陽台澆水' },
  ],
  cooldownSec: 600,
};

/** 平台的固定說明（不含使用者的裝置）。 */
export function platformGuide(): string {
  const components = COMPONENTS.map((c) => {
    const fields = stateFields(c).map((f) => `${f.field}（${f.title}，${f.kind === 'boolean' ? 'true/false' : `數字${f.min !== undefined ? ` ${f.min}–${f.max}` : ''}`}）`);
    const commands = Object.entries(c.commands).map(([name, cmd]) => {
      const props = Object.keys((cmd.args.properties ?? {}) as object);
      return `${name}（${cmd.title}${props.length ? `；參數 ${props.join('、')}` : ''}）`;
    });
    const events = Object.entries(c.events).map(([name, ev]) => `${name}（${ev.title}）`);
    return [
      `- **${c.type}**：${c.title}。${c.description}`,
      `  - 可判斷的數值：${fields.join('、') || '無'}`,
      `  - 可下的指令：${commands.join('、') || '無（只能讀取）'}`,
      ...(events.length ? [`  - 會發出的事件：${events.join('、')}`] : []),
    ].join('\n');
  });

  return [
    '# IOT Manager 說明',
    '',
    'IOT Manager 管理使用者家中的 ESP32 板子。每台「裝置」是一塊板子，上面接了若干「元件」（繼電器、感測器…）。',
    '',
    '## 重要觀念',
    '',
    '- **虛擬板與實體板**：新裝置一律是虛擬板，在伺服器裡模擬運作，不需要硬體。使用者測試滿意後，會自己在網站上把它搬到實體板。',
    '  在虛擬板上可以放心操作與實驗；對實體板下指令會讓真的東西動作（開燈、開水泵），請先確認使用者的意思。',
    '- **你不需要寫任何韌體或程式**。板子的行為由「元件設定」與「規則」決定，兩者都是資料。',
    '- **使用者不熟電路**。說明接線時用白話，例如「接到板子上標示 26 的腳」；接線步驟請用工具取得，不要自己推測腳位。',
    '- 所有修改都會經過平台檢查。被拒絕時會附上白話原因，請依原因修正後再試，不要重複送出相同內容。',
    '- 刪除裝置、把虛擬板搬到實體板、更新韌體，只能由使用者本人在網站上操作；你可以告訴他們去哪裡按。',
    '',
    '## 板子型號',
    '',
    ...BOARDS.map((b) => `- **${b.id}**：${b.title}。${b.description}`),
    '',
    '## 元件類型',
    '',
    ...components,
    '',
    '## 自動化規則',
    '',
    '規則是「什麼時候（trigger）＋而且（conditions，選填）＋就做這些事（actions，依序）」。格式：',
    '',
    '```json',
    JSON.stringify(RULE_EXAMPLE, null, 2),
    '```',
    '',
    '- `trigger` 三選一：',
    '  - `{ "type": "state", deviceId, componentId, field, op, value }`：數值或狀態「變成」符合的那一刻執行一次，持續符合不會重複。',
    '    `op` 為 lt（低於）、lte、gt（高於）、gte、eq、ne；開關類的欄位只能用 eq／ne，`value` 為 true／false。',
    '  - `{ "type": "time", "at": "HH:MM", "days": [0-6] }`：固定時間。days 的 0 是週日、6 是週六；依伺服器的時區。',
    '  - `{ "type": "event", deviceId, componentId, name }`：元件發出事件時。',
    '- `conditions`：`{ "type": "state", … }`（同上，但表示「目前是」）或 `{ "type": "time_between", "from": "HH:MM", "to": "HH:MM" }`（可跨午夜）。',
    '- `actions`：`{ "type": "command", deviceId, componentId, name, args }`、`{ "type": "delay", "seconds": 秒數 }`、`{ "type": "notify", "message": "文字" }`。',
    `- 上限：動作最多 ${RULE_LIMITS.actions} 個、附加條件最多 ${RULE_LIMITS.conditions} 個、等待時間合計最多 ${RULE_LIMITS.totalDelaySeconds} 秒。`,
    '- `cooldownSec`：執行後多少秒內不再執行。數值會在門檻附近上下跳動時（例如溫度、溼度）建議設定。',
    '- 要「開一段時間再關」，就用 command（開）→ delay → command（關）三個動作。',
    '- 規則由伺服器執行；伺服器關機或斷網時不會動作。',
    '',
  ].join('\n');
}

/** 使用者目前有哪些裝置、元件與規則。代號就是規則與工具裡要填的 deviceId、componentId。 */
export function describeSetup(devices: readonly GuideDevice[], rules: readonly (RuleDefinition & { id?: string })[] = []): string {
  const lines: string[] = ['# 目前的裝置', ''];
  if (devices.length === 0) lines.push('（還沒有任何裝置。）', '');
  for (const d of devices) {
    const board = BOARDS.find((b) => b.id === d.boardId);
    lines.push(`## ${d.name}（deviceId：\`${d.id}\`）`);
    lines.push(`- 板子：${board?.title ?? d.boardId}；${d.runtime === 'virtual' ? '虛擬板' : '實體板'}；${d.online ? '在線' : '離線'}`);
    if (d.config.components.length === 0) lines.push('- 還沒有接任何元件。');
    for (const c of d.config.components) {
      const def = getComponentDef(c.type);
      const label = d.labels?.[c.id];
      const state = d.states?.[c.id]?.state;
      lines.push(`- \`${c.id}\`${label ? `「${label}」` : ''}：${def?.title ?? c.type}（${c.type}）${state !== undefined ? `，目前 ${JSON.stringify(state)}` : ''}`);
    }
    lines.push('');
  }
  lines.push('# 目前的規則', '');
  if (rules.length === 0) lines.push('（還沒有任何規則。）');
  for (const r of rules) {
    const broken = !validateRule(r, devices).ok;
    lines.push(`- ${r.id ? `\`${r.id}\` ` : ''}**${r.name}**${r.enabled ? '' : '（已停用）'}${broken ? '（目前無法執行：提到的裝置或元件已不存在）' : ''}：${describeRule(r, devices)}`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * 「複製給 AI 的說明」：不裝擴充套件時，使用者把這段貼到任何聊天介面，再把 AI 回覆的規則貼回網站。
 */
export function rulePrompt(devices: readonly GuideDevice[], rules: readonly (RuleDefinition & { id?: string })[] = []): string {
  return [
    platformGuide(),
    describeSetup(devices, rules),
    '# 請你做的事',
    '',
    '我會用白話描述想要的自動化。請依上面的規則格式，回覆**一個** JSON 物件（放在 ```json 區塊裡），',
    'deviceId 與 componentId 必須使用上面列出的代號。不確定我指的是哪個元件時，先問我，不要猜。',
    '我會把你回覆的 JSON 貼回 IOT Manager，由它檢查後才會生效。',
    '',
    '我的需求：',
    '',
  ].join('\n');
}

/** 從 AI 的回覆（可能夾著說明文字）裡取出第一個 JSON 物件；找不到時回傳 undefined。 */
export function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidates = fenced ? [fenced[1]!, text] : [text];
  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    if (start < 0) continue;
    // 從第一個 { 開始，找出能成功解析的最長片段。
    for (let end = candidate.lastIndexOf('}'); end > start; end = candidate.lastIndexOf('}', end - 1)) {
      try {
        const value: unknown = JSON.parse(candidate.slice(start, end + 1));
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
      } catch {
        // 繼續往前找。
      }
    }
  }
  return undefined;
}
