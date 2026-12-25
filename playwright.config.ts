import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
// @ts-expect-error 打包腳本是純 JavaScript，沒有型別宣告
import { packageFirmware } from './scripts/package-firmware.mjs';

// 端對端測試：啟動「建置後」的伺服器（含前端），用手機尺寸的瀏覽器實際操作。
// 每次執行都用全新的資料庫。執行前需先 pnpm build。
const PORT = Number(process.env.E2E_PORT ?? 3940);
const dataDir = mkdtempSync(join(tmpdir(), 'iot-e2e-'));

// 假的韌體檔：端對端測試不會真的燒錄，但網頁燒錄頁與無線更新需要伺服器上「有韌體」。
const firmwareBuild = join(dataDir, 'firmware-build');
export const E2E_FIRMWARE_VERSION = '9.9.9';
for (const chip of ['esp32', 'esp32s3', 'esp32c3']) {
  mkdirSync(join(firmwareBuild, chip), { recursive: true });
  writeFileSync(join(firmwareBuild, chip, 'merged.bin'), `e2e-merged-${chip}`);
  writeFileSync(join(firmwareBuild, chip, 'firmware.bin'), `e2e-app-${chip}`);
}
const firmwareDir = join(dataDir, 'firmware');
packageFirmware(firmwareBuild, firmwareDir, E2E_FIRMWARE_VERSION);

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
      FIRMWARE_DIR: firmwareDir,
    },
  },
});
