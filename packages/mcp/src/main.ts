// Claude 桌面版擴充套件的進入點（stdio）。
//   node iot-manager-mcp.mjs [--url http://localhost:3000] [--token iotm_…]
// 設定也可以來自環境變數（擴充套件的設定欄位）：IOT_MANAGER_URL、IOT_MANAGER_TOKEN。
// 這裡絕對不能寫 stdout：那是 MCP 協定用的。訊息一律寫到 stderr。
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createClient, normalizeBaseUrl } from './client.js';
import { createMcpServer } from './tools.js';

declare const __VERSION__: string | undefined;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
/** 擴充套件的設定欄位留空時，會是空字串或沒被替換的樣板字串。 */
function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && !value.startsWith('${') ? value : undefined;
}

const baseUrl = normalizeBaseUrl(arg('url') ?? env('IOT_MANAGER_URL'));
const token = arg('token') ?? env('IOT_MANAGER_TOKEN');
const server = createMcpServer(createClient(baseUrl, token), typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0');
await server.connect(new StdioServerTransport());
console.error(`iot-manager: 已啟動，連線到 ${baseUrl}${token ? '' : '（尚未設定連線權杖）'}`);
