// 驗證 contract/ 並產生韌體用的標頭檔。
// 用法：node scripts/contract.mjs check | gen
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const topicsPath = join(root, 'contract/mqtt-topics.json');
const headerPath = join(root, 'firmware/lib/iotcore/src/contract_topics.h');
const mode = process.argv[2];

const errors = [];
const fail = (msg) => errors.push(msg);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail(`${path}: 不是合法的 JSON (${e.message})`);
    return undefined;
  }
}

const contract = readJson(topicsPath);
const DIRECTIONS = ['device-to-platform', 'platform-to-device'];
const PLACEHOLDERS = ['deviceId', 'componentId'];

if (contract) {
  if (!Number.isInteger(contract.contractVersion) || contract.contractVersion < 1) {
    fail('mqtt-topics.json: contractVersion 必須是正整數');
  }
  const seen = new Set();
  for (const [name, t] of Object.entries(contract.topics ?? {})) {
    const where = `mqtt-topics.json: topics.${name}`;
    if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) fail(`${where}: 名稱必須是 camelCase`);
    if (typeof t.pattern !== 'string') { fail(`${where}: 缺少 pattern`); continue; }
    if (!DIRECTIONS.includes(t.direction)) fail(`${where}: direction 必須是 ${DIRECTIONS.join(' 或 ')}`);
    if (typeof t.retained !== 'boolean') fail(`${where}: retained 必須是布林值`);
    if (typeof t.description !== 'string' || !t.description) fail(`${where}: 缺少 description`);
    if (!t.pattern.startsWith('iot/{deviceId}/')) fail(`${where}: pattern 必須以 iot/{deviceId}/ 開頭`);
    for (const m of t.pattern.matchAll(/\{([^}]*)\}/g)) {
      if (!PLACEHOLDERS.includes(m[1])) fail(`${where}: 不認得的佔位符 {${m[1]}}`);
    }
    if (/[+#]/.test(t.pattern)) fail(`${where}: pattern 不可含 MQTT 萬用字元`);
    if (seen.has(t.pattern)) fail(`${where}: pattern 與其他主題重複`);
    seen.add(t.pattern);
  }
  if (seen.size === 0) fail('mqtt-topics.json: 沒有任何主題');
}

// components/ 與 boards/ 內的檔案至少要是合法 JSON（結構驗證在 M1 加入）。
for (const dir of ['contract/components', 'contract/boards']) {
  const abs = join(root, dir);
  if (!existsSync(abs)) { fail(`${dir}: 目錄不存在`); continue; }
  for (const f of readdirSync(abs)) {
    if (f.endsWith('.json')) readJson(join(abs, f));
  }
}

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
    const fmt = t.pattern.replace(/\{[^}]*\}/g, '%s');
    lines.push(`#define IOT_TOPIC_FMT_${name.toUpperCase()} "${fmt}"`);
  }
  lines.push('');
  return lines.join('\n');
}

if (errors.length === 0 && contract) {
  const header = renderHeader(contract);
  if (mode === 'gen') {
    writeFileSync(headerPath, header);
    console.log(`已產生 ${headerPath}`);
  } else if (mode === 'check') {
    const current = existsSync(headerPath) ? readFileSync(headerPath, 'utf8') : '';
    if (current !== header) fail('contract_topics.h 與合約不一致，請執行 pnpm contract:gen');
  } else {
    fail('用法：node scripts/contract.mjs check | gen');
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`✗ ${e}`);
  process.exit(1);
}
if (mode === 'check') console.log(`合約檢查通過（${Object.keys(contract.topics).length} 個主題）`);
