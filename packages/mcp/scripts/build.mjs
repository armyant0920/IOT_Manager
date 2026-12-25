// 產生 Claude 桌面版擴充套件：
//   dist/iot-manager-mcp.mjs  橋接程式（單一檔案，不需要 node_modules）
//   dist/iot-manager.mcpb     擴充套件（zip：manifest.json、圖示、橋接程式）
// Claude 桌面版用它自帶的 Node 執行，使用者不必另外安裝任何東西。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zip } from './zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, 'dist');
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, 'src/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  outfile: join(out, 'iot-manager-mcp.mjs'),
  define: { __VERSION__: JSON.stringify(version) },
  // 部分相依套件是 CommonJS，在 ESM 輸出裡需要 require。
  banner: { js: "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
  legalComments: 'none',
});

export const manifest = {
  manifest_version: '0.3',
  name: 'iot-manager',
  display_name: 'IOT Manager',
  version,
  description: 'Let Claude set up and automate your IOT Manager devices: add virtual boards, wire components, create rules and test them.',
  long_description:
    '讓 Claude 幫你操作自己架的 IOT Manager：新增虛擬板、接上元件、說明怎麼接線、建立自動化規則並測試。\n\n' +
    '安裝後先到 IOT Manager 網站的「設定」產生一組連線權杖，貼到這個擴充套件的設定裡。' +
    '然後開一個新對話，例如說：「幫我在陽台做一個自動澆水：土太乾就開水泵 10 秒」。\n\n' +
    'Claude 做的每個動作都會經過 IOT Manager 的檢查。刪除裝置、把虛擬板搬到實體板、更新韌體，只能由你本人在網站上操作。',
  author: { name: 'IOT Manager' },
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/iot-manager-mcp.mjs',
    mcp_config: {
      command: 'node',
      args: ['${__dirname}/server/iot-manager-mcp.mjs'],
      env: { IOT_MANAGER_URL: '${user_config.url}', IOT_MANAGER_TOKEN: '${user_config.token}' },
    },
  },
  user_config: {
    url: {
      type: 'string',
      title: '網站位址',
      description: 'IOT Manager 的網址。伺服器和 Claude 桌面版在同一台電腦時不用改。',
      default: 'http://localhost:3000',
      required: false,
    },
    token: {
      type: 'string',
      title: '連線權杖',
      description: '在 IOT Manager 網站的「設定」→「產生連線權杖」取得，整串貼上（iotm_ 開頭）。',
      sensitive: true,
      required: true,
    },
  },
  keywords: ['iot', 'esp32', 'home automation'],
  license: 'UNLICENSED',
  compatibility: { platforms: ['win32', 'darwin', 'linux'], runtimes: { node: '>=18.0.0' } },
};

const bundle = zip([
  ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))],
  ['icon.png', readFileSync(join(root, 'assets/icon.png'))],
  ['server/iot-manager-mcp.mjs', readFileSync(join(out, 'iot-manager-mcp.mjs'))],
]);
writeFileSync(join(out, 'iot-manager.mcpb'), bundle);
console.log(`dist/iot-manager-mcp.mjs、dist/iot-manager.mcpb（${(bundle.length / 1024).toFixed(0)} KB）`);
