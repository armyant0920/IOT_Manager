// 驗證 contract/ 並產生由它衍生的檔案。
// 用法：node scripts/contract.mjs check | gen
//   產生檔：firmware/lib/iotcore/src/contract_topics.h、packages/core/src/generated/contract.ts
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];
const errors = [];
const fail = (msg) => errors.push(msg);
const ajv = new Ajv({ allErrors: true, strict: false });

function readJson(rel) {
  try {
    return JSON.parse(readFileSync(join(root, rel), 'utf8'));
  } catch (e) {
    fail(`${rel}: 不是合法的 JSON (${e.message})`);
    return undefined;
  }
}
function listJson(dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) { fail(`${dir}: 目錄不存在`); return []; }
  return readdirSync(abs).filter((f) => f.endsWith('.json')).sort();
}
function checkSchema(schema, where) {
  try { ajv.compile(schema); } catch (e) { fail(`${where}: 不是合法的 JSON Schema (${e.message})`); }
}
function validateWith(validate, data, where) {
  if (!validate(data)) {
    for (const e of validate.errors ?? []) fail(`${where}${e.instancePath}: ${e.message}`);
    return false;
  }
  return true;
}

// ---------- MQTT 主題 ----------
const topics = readJson('contract/mqtt-topics.json');
const DIRECTIONS = ['device-to-platform', 'platform-to-device'];
if (topics) {
  if (!Number.isInteger(topics.contractVersion) || topics.contractVersion < 1) {
    fail('mqtt-topics.json: contractVersion 必須是正整數');
  }
  const seen = new Set();
  for (const [name, t] of Object.entries(topics.topics ?? {})) {
    const where = `mqtt-topics.json: topics.${name}`;
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) fail(`${where}: 名稱必須是 camelCase`);
    if (typeof t.pattern !== 'string') { fail(`${where}: 缺少 pattern`); continue; }
    if (!DIRECTIONS.includes(t.direction)) fail(`${where}: direction 必須是 ${DIRECTIONS.join(' 或 ')}`);
    if (typeof t.retained !== 'boolean') fail(`${where}: retained 必須是布林值`);
    if (typeof t.description !== 'string' || !t.description) fail(`${where}: 缺少 description`);
    if (!t.pattern.startsWith('iot/{deviceId}/')) fail(`${where}: pattern 必須以 iot/{deviceId}/ 開頭`);
    for (const m of t.pattern.matchAll(/\{([^}]*)\}/g)) {
      if (!['deviceId', 'componentId'].includes(m[1])) fail(`${where}: 不認得的佔位符 {${m[1]}}`);
    }
    if (/[+#]/.test(t.pattern)) fail(`${where}: pattern 不可含 MQTT 萬用字元`);
    if (seen.has(t.pattern)) fail(`${where}: pattern 與其他主題重複`);
    seen.add(t.pattern);
  }
  if (seen.size === 0) fail('mqtt-topics.json: 沒有任何主題');
}

// ---------- 訊息內容 ----------
const messages = readJson('contract/messages.json');
if (messages && topics) {
  for (const name of Object.keys(topics.topics ?? {})) {
    if (!(name in messages)) fail(`messages.json: 缺少主題 ${name} 的內容定義`);
  }
  for (const [name, m] of Object.entries(messages)) {
    if (!(name in (topics.topics ?? {}))) fail(`messages.json: ${name} 不是合約中的主題`);
    if (!['text', 'json'].includes(m.encoding)) fail(`messages.json: ${name}.encoding 必須是 text 或 json`);
    if (m.schema) checkSchema(m.schema, `messages.json: ${name}.schema`);
  }
}

// ---------- 腳位旗標 ----------
const pinFlags = readJson('contract/pin-flags.json');
if (pinFlags) {
  for (const [flag, def] of Object.entries(pinFlags)) {
    const where = `pin-flags.json: ${flag}`;
    if (!['error', 'warning', 'info'].includes(def.severity)) fail(`${where}: severity 必須是 error、warning 或 info`);
    if (!def.title || !def.explain) fail(`${where}: 需要 title 與 explain`);
  }
}

// ---------- 元件 ----------
const componentSchema = readJson('contract/schema/component.schema.json');
const componentFiles = listJson('contract/components');
if (componentSchema) {
  const validate = ajv.compile(componentSchema);
  for (const f of componentFiles) {
    const rel = `contract/components/${f}`;
    const c = readJson(rel);
    if (!c || !validateWith(validate, c, rel)) continue;
    if (`${c.type}.json` !== f) fail(`${rel}: 檔名必須是 ${c.type}.json`);
    checkSchema(c.options, `${rel}: options`);
    checkSchema(c.state, `${rel}: state`);
    for (const [n, cmd] of Object.entries(c.commands)) checkSchema(cmd.args, `${rel}: commands.${n}.args`);
    for (const [n, ev] of Object.entries(c.events)) checkSchema(ev.payload, `${rel}: events.${n}.payload`);
    const roles = c.pins.map((p) => p.role);
    if (new Set(roles).size !== roles.length) fail(`${rel}: pins 的 role 重複`);
    const termIds = c.terminals.map((t) => t.id);
    if (new Set(termIds).size !== termIds.length) fail(`${rel}: terminals 的 id 重複`);
    for (const role of roles) {
      const n = c.terminals.filter((t) => t.kind === 'signal' && t.role === role).length;
      if (n !== 1) fail(`${rel}: 角色 ${role} 必須剛好對應一個 signal 接腳（目前 ${n} 個）`);
    }
    for (const t of c.terminals) {
      const where = `${rel}: terminals.${t.id}`;
      if (t.kind === 'signal' && !roles.includes(t.role)) fail(`${where}: signal 接腳的 role 必須是 pins 中的角色`);
      if (t.kind === 'signal' && t.when) fail(`${where}: signal 接腳不可有 when（角色永遠需要接線）`);
      if (t.kind !== 'signal' && t.role !== undefined) fail(`${where}: 只有 signal 接腳可以有 role`);
      if (t.kind === 'power' && (!t.accepts || !t.note)) fail(`${where}: power 接腳需要 accepts 與 note`);
      if (t.kind !== 'power' && t.accepts) fail(`${where}: 只有 power 接腳可以有 accepts`);
      if (t.when && !(t.when.option in (c.options.properties ?? {}))) fail(`${where}: when 參照不存在的選項 ${t.when.option}`);
    }
    if (!c.terminals.some((t) => t.kind === 'ground' && !t.when)) fail(`${rel}: 至少要有一個固定的 ground 接腳`);
    for (const tid of Object.keys(c.wokwi?.terminals ?? {})) {
      if (!termIds.includes(tid)) fail(`${rel}: wokwi.terminals 參照不存在的接腳 ${tid}`);
    }
    for (const cr of c.conditionalRequires ?? []) {
      if (!roles.includes(cr.role)) fail(`${rel}: conditionalRequires 參照不存在的 role ${cr.role}`);
      if (!(cr.option in (c.options.properties ?? {}))) fail(`${rel}: conditionalRequires 參照不存在的選項 ${cr.option}`);
    }
    for (const [opt, def] of Object.entries(c.options.properties ?? {})) {
      if (!def.title) fail(`${rel}: 選項 ${opt} 需要 title（給使用者看的名稱）`);
      if (!('default' in def)) fail(`${rel}: 選項 ${opt} 需要 default`);
    }
  }
  if (componentFiles.length === 0) fail('contract/components: 沒有任何元件');
}

// ---------- 板子 ----------
const boardSchema = readJson('contract/schema/board.schema.json');
const boardFiles = listJson('contract/boards');
if (boardSchema && pinFlags) {
  const validate = ajv.compile(boardSchema);
  for (const f of boardFiles) {
    const rel = `contract/boards/${f}`;
    const b = readJson(rel);
    if (!b || !validateWith(validate, b, rel)) continue;
    if (`${b.id}.json` !== f) fail(`${rel}: 檔名必須是 ${b.id}.json`);
    const gpios = new Set();
    const slots = new Set();
    const gpioLabels = new Set();
    for (const p of b.pins) {
      const slot = `${p.side}/${p.index}`;
      if (slots.has(slot)) fail(`${rel}: 位置 ${slot} 重複`);
      slots.add(slot);
      if (p.kind !== 'gpio') continue;
      if (gpios.has(p.gpio)) fail(`${rel}: GPIO ${p.gpio} 重複`);
      gpios.add(p.gpio);
      if (gpioLabels.has(p.label)) fail(`${rel}: 腳位標示 ${p.label} 重複`);
      gpioLabels.add(p.label);
      for (const flag of p.flags) {
        if (!(flag in pinFlags)) fail(`${rel}: GPIO ${p.gpio} 使用了未定義的旗標 ${flag}`);
      }
      if (p.flags.includes('input_only') && p.caps.includes('digital_out')) {
        fail(`${rel}: GPIO ${p.gpio} 標為只能輸入卻有 digital_out`);
      }
      if (p.flags.includes('adc2') && p.caps.includes('adc')) {
        fail(`${rel}: GPIO ${p.gpio} 標為 adc2 卻有 adc 能力`);
      }
      if (p.flags.includes('flash') && p.caps.length > 0) {
        fail(`${rel}: GPIO ${p.gpio} 是快閃記憶體腳，不應有任何能力`);
      }
      if (p.flags.includes('strapping') && !p.note) {
        fail(`${rel}: GPIO ${p.gpio} 是開機設定腳，需要 note 說明開機時的要求`);
      }
    }
    for (const side of ['left', 'right']) {
      const idx = b.pins.filter((p) => p.side === side).map((p) => p.index).sort((a, c) => a - c);
      if (idx.some((v, i) => v !== i)) fail(`${rel}: ${side} 側的 index 必須從 0 連續編號`);
    }
    for (const slot of Object.keys(b.wokwi?.pinNames ?? {})) {
      if (!slots.has(slot)) fail(`${rel}: wokwi.pinNames 參照不存在的位置 ${slot}`);
    }
    if (b.wokwi) {
      const names = b.pins.map((p) => b.wokwi.pinNames?.[`${p.side}/${p.index}`] ?? p.label);
      if (new Set(names).size !== names.length) fail(`${rel}: wokwi 的腳位名稱有重複（共用標示的腳必須在 pinNames 中各自命名）`);
    }
    for (const kind of ['ground', 'power_3v3']) {
      if (!b.pins.some((p) => p.kind === kind)) fail(`${rel}: 缺少 ${kind} 腳`);
    }
  }
  if (boardFiles.length === 0) fail('contract/boards: 沒有任何板子');
}

// ---------- 行為一致性情境 ----------
const scenarios = readJson('contract/scenarios.json');
if (scenarios) {
  const names = new Set();
  if (!Array.isArray(scenarios.scenarios) || scenarios.scenarios.length === 0) fail('scenarios.json: 沒有任何情境');
  for (const sc of scenarios.scenarios ?? []) {
    const where = `scenarios.json: ${sc.name}`;
    if (!sc.name || names.has(sc.name)) fail(`${where}: 名稱缺少或重複`);
    names.add(sc.name);
    if (!Array.isArray(sc.components) || !Array.isArray(sc.steps) || sc.steps.length === 0) fail(`${where}: 需要 components 與 steps`);
    for (const c of sc.components ?? []) {
      if (!componentFiles.includes(`${c.type}.json`)) fail(`${where}: 元件類型 ${c.type} 不在合約中`);
    }
    for (const [i, step] of (sc.steps ?? []).entries()) {
      const actions = ['config', 'cmd', 'input'].filter((k) => k in step);
      if (actions.length > 1) fail(`${where}: 第 ${i + 1} 步只能有一個動作`);
      if (!step.expect) fail(`${where}: 第 ${i + 1} 步缺少 expect`);
      for (const k of Object.keys(step)) {
        if (!['config', 'cmd', 'input', 'advanceMs', 'expect'].includes(k)) fail(`${where}: 第 ${i + 1} 步有不認得的欄位 ${k}`);
      }
    }
  }
  const covered = new Set((scenarios.scenarios ?? []).flatMap((sc) => (sc.components ?? []).map((c) => c.type)));
  for (const f of componentFiles) {
    if (!covered.has(f.replace(/\.json$/, ''))) fail(`scenarios.json: 沒有任何情境涵蓋元件 ${f}`);
  }
}

// ---------- 產生檔 ----------
function renderHeader(c) {
  const lines = [
    '// 由 scripts/contract.mjs 從 contract/mqtt-topics.json 產生，請勿手動修改。',
    '// 重新產生：pnpm contract:gen',
    '#pragma once',
    '',
    `#define IOT_CONTRACT_VERSION ${c.contractVersion}`,
    '',
    '// 主題樣板：%s 依序代入 deviceId、componentId（若有）。',
  ];
  for (const [name, t] of Object.entries(c.topics)) {
    lines.push(`#define IOT_TOPIC_FMT_${name.toUpperCase()} "${t.pattern.replace(/\{[^}]*\}/g, '%s')}"`);
  }
  lines.push('');
  return lines.join('\n');
}
function renderCoreIndex() {
  const ident = (prefix, file) => prefix + file.replace(/\.json$/, '').replace(/[^A-Za-z0-9]/g, '_');
  const lines = [
    '// 由 scripts/contract.mjs 產生，請勿手動修改。重新產生：pnpm contract:gen',
    "import topics from '../../../../contract/mqtt-topics.json' with { type: 'json' };",
    "import messages from '../../../../contract/messages.json' with { type: 'json' };",
    "import pinFlags from '../../../../contract/pin-flags.json' with { type: 'json' };",
    "import scenarios from '../../../../contract/scenarios.json' with { type: 'json' };",
  ];
  for (const f of componentFiles) lines.push(`import ${ident('c_', f)} from '../../../../contract/components/${f}' with { type: 'json' };`);
  for (const f of boardFiles) lines.push(`import ${ident('b_', f)} from '../../../../contract/boards/${f}' with { type: 'json' };`);
  lines.push('');
  lines.push('export const rawTopics = topics;');
  lines.push('export const rawMessages = messages;');
  lines.push('export const rawPinFlags = pinFlags;');
  lines.push('export const rawScenarios = scenarios;');
  lines.push(`export const rawComponents: unknown[] = [${componentFiles.map((f) => ident('c_', f)).join(', ')}];`);
  lines.push(`export const rawBoards: unknown[] = [${boardFiles.map((f) => ident('b_', f)).join(', ')}];`);
  lines.push('');
  return lines.join('\n');
}

const generated = [
  ['firmware/lib/iotcore/src/contract_topics.h', () => renderHeader(topics)],
  ['packages/core/src/generated/contract.ts', renderCoreIndex],
];

if (errors.length === 0) {
  for (const [rel, render] of generated) {
    const abs = join(root, rel);
    const content = render();
    if (mode === 'gen') {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
      console.log(`已產生 ${rel}`);
    } else if (mode === 'check') {
      const current = existsSync(abs) ? readFileSync(abs, 'utf8') : '';
      if (current !== content) fail(`${rel} 與合約不一致，請執行 pnpm contract:gen`);
    }
  }
  if (mode !== 'gen' && mode !== 'check') fail('用法：node scripts/contract.mjs check | gen');
}

if (errors.length > 0) {
  for (const e of errors) console.error(`✗ ${e}`);
  process.exit(1);
}
if (mode === 'check') {
  console.log(
    `合約檢查通過（${Object.keys(topics.topics).length} 個主題、${componentFiles.length} 種元件、${boardFiles.length} 種板子）`,
  );
}
