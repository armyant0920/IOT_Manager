// 冒煙測試：把「打包好的」橋接程式當成 Claude 桌面版會執行的樣子啟動（stdio），
// 對著一台正在執行的 IOT Manager 走一小段真實流程。
//   node packages/mcp/scripts/smoke.mjs <伺服器網址> [橋接程式路徑]
// 伺服器必須是全新的（還沒建立管理者帳號）。
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const baseUrl = process.argv[2];
const bridge = process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), '../dist/iot-manager-mcp.mjs');
if (!baseUrl) {
  console.error('用法：node packages/mcp/scripts/smoke.mjs <伺服器網址> [橋接程式路徑]');
  process.exit(2);
}
const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

// 以使用者的身分建立帳號並產生連線權杖（等同在網站的「設定」頁按按鈕）。
const setup = await fetch(`${baseUrl}/api/auth/setup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'smoke', password: 'smoke-test-password' }),
});
if (setup.status !== 201) fail(`建立帳號失敗（${setup.status}）；伺服器必須是全新的`);
const cookie = setup.headers.get('set-cookie').split(';')[0];
const created = await fetch(`${baseUrl}/api/tokens`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name: 'smoke' }) });
const { token } = await created.json();

const client = new Client({ name: 'smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [bridge], env: { ...process.env, IOT_MANAGER_URL: baseUrl, IOT_MANAGER_TOKEN: token } }));
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.map((c) => c.text).join('\n');
  if (result.isError) fail(`${name}：${text}`);
  return text;
};

try {
  const { tools } = await client.listTools();
  if (tools.length < 10) fail(`工具數量不對：${tools.length}`);
  if (!(await call('get_guide')).includes('IOT Manager 說明')) fail('get_guide 的內容不對');
  const device = await call('create_virtual_device', { name: '冒煙測試', boardId: 'esp32-devkitc-38' });
  const deviceId = /`([^`]+)`/.exec(device)[1];
  await call('add_component', { deviceId, type: 'relay', name: '燈', componentId: 'lamp' });
  const after = await call('send_command', { deviceId, componentId: 'lamp', name: 'set', args: { on: true } });
  if (!after.includes('{"on":true}')) fail(`下指令後狀態不對：${after}`);
  const rule = await call('create_rule', {
    rule: { name: '測試', trigger: { type: 'time', at: '07:00', days: [1] }, actions: [{ type: 'command', deviceId, componentId: 'lamp', name: 'set', args: { on: false } }] },
  });
  if (!rule.includes('週一 07:00：關閉「冒煙測試」的「燈」')) fail(`規則的描述不對：${rule}`);
  const ruleId = /`(rule-[0-9a-f]+)`/.exec(rule)[1];
  if ((await call('run_rule', { ruleId })) !== '執行成功。') fail('run_rule 沒有成功');
  if (!(await call('get_setup')).includes('目前 {"on":false}')) fail('規則執行後燈沒有關');
  console.log(`擴充套件冒煙測試通過（${tools.length} 個工具；建板子 → 接元件 → 下指令 → 建規則 → 執行）`);
} finally {
  await client.close();
}
