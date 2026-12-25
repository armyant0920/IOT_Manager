import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// 端對端測試：啟動「建置後」的伺服器（含前端），用手機尺寸的瀏覽器實際操作。
// 每次執行都用全新的資料庫。執行前需先 pnpm build。
const PORT = Number(process.env.E2E_PORT ?? 3940);
const dataDir = mkdtempSync(join(tmpdir(), 'iot-e2e-'));

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...devices['Pixel 7'],
    locale: 'zh-TW',
    trace: 'off',
  },
  webServer: {
    command: 'node packages/server/dist/main.js',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      MQTT_PORT: String(PORT + 1),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      WEB_DIST: 'packages/web/dist',
    },
  },
});
