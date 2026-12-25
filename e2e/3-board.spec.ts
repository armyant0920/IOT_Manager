// 搬到實體板：燒錄頁 → 寫入連線設定 → 板子上線 → 實際操作 → 無線更新 → 切回虛擬。
// 「板子」由測試扮演：瀏覽器端用假的序列埠收設定，再由測試以真正的 MQTT 連線連上伺服器。
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import mqtt, { type MqttClient } from 'mqtt';
import { card, createVirtualBoard, shot, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

const MQTT_PORT = Number(process.env.E2E_PORT ?? 3940) + 1;
const HOST = '192.168.1.50';
let provision: { ssid: string; password: string; host: string; port: number; deviceId: string; token: string } | undefined;
let board: MqttClient | undefined;
const received: { topic: string; payload: string }[] = [];

/** 在頁面裡裝上假的序列埠：行為和燒好韌體的板子一樣，收到設定就交給測試。 */
async function installFakeSerial(page: Page) {
  await page.exposeFunction('__onProvision', (line: string) => {
    provision = JSON.parse(line).provision;
  });
  await page.addInitScript(() => {
    const port = {
      readable: null as ReadableStream<Uint8Array> | null,
      writable: null as WritableStream<Uint8Array> | null,
      async open() {
        let push: (s: string) => void = () => {};
        port.readable = new ReadableStream<Uint8Array>({ start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))) });
        port.writable = new WritableStream<Uint8Array>({
          write(chunk) {
            for (const line of new TextDecoder().decode(chunk).split('\n').filter(Boolean)) {
              if (line.includes('"status"')) push('{"iot":{"firmware":"0.1.0","chip":"esp32","provisioned":false}}\r\n');
              if (line.includes('"provision"')) {
                void (window as unknown as { __onProvision(l: string): Promise<void> }).__onProvision(line);
                push('{"provisioned":true}\r\n');
              }
            }
          },
        });
      },
      async close() {},
      async setSignals() {},
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => port } });
  });
}

async function openBoardTab(page: Page) {
  await signIn(page);
  await page.getByRole('link', { name: /車庫/ }).click();
  await page.getByRole('tab', { name: '板子' }).click();
}

test.afterAll(() => {
  board?.end(true);
});

test('虛擬板：板子分頁說明現況，並帶著走到燒錄步驟', async ({ page }) => {
  await installFakeSerial(page);
  await signIn(page);
  await createVirtualBoard(page, '車庫');
  await page.getByRole('button', { name: '接上第一個元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: '繼電器' });
  await dialog.getByLabel('名稱（選填）').fill('車庫燈');
  await dialog.locator('select[name=pin-signal]').selectOption({ label: '標示 26' });
  await dialog.getByRole('button', { name: '接上' }).click();
  await card(page, 'relay1').getByRole('switch').click();
  await expect(card(page, 'relay1').getByTestId('relay-state')).toHaveText('開');

  await page.getByRole('tab', { name: '板子' }).click();
  await expect(page.getByTestId('board-status')).toContainText('目前是虛擬板');
  await shot(page, '21-板子分頁-虛擬');

  await page.getByRole('button', { name: '搬到實體板' }).click();
  const wizard = page.getByTestId('wizard');
  await expect(wizard.locator('[aria-current=step]')).toHaveText('接線');
  await expect(wizard).toContainText('這塊板子設定了 1 個元件');
  await wizard.getByRole('button', { name: '已經接好，下一步' }).click();

  await expect(wizard.locator('[aria-current=step]')).toHaveText('燒錄韌體');
  await expect(wizard.locator('esp-web-install-button')).toHaveAttribute('manifest', '/firmware/manifest.json');
  await expect(wizard.getByRole('button', { name: '燒錄韌體 9.9.9' })).toBeVisible();
  await shot(page, '22-燒錄韌體');

  // 燒錄頁指向的 manifest 與韌體檔確實存在，且不需登入（板子更新時沒有登入身分）。
  const anonymous = await page.context().browser()!.newContext();
  const manifest = await anonymous.request.get(`${new URL(page.url()).origin}/firmware/manifest.json`);
  expect(manifest.ok()).toBe(true);
  const builds = (await manifest.json()).builds as { chipFamily: string; parts: { path: string; offset: number }[] }[];
  expect(builds.map((b) => b.chipFamily)).toEqual(['ESP32', 'ESP32-S3', 'ESP32-C3']);
  for (const b of builds) {
    const bin = await anonymous.request.get(`${new URL(page.url()).origin}/firmware/${b.parts[0]!.path}`);
    expect(bin.ok(), b.parts[0]!.path).toBe(true);
  }
  await anonymous.close();
});

test('寫入連線設定：裝置切換成實體，等待板子上線', async ({ page }) => {
  await installFakeSerial(page);
  await openBoardTab(page);
  await page.getByRole('button', { name: '搬到實體板' }).click();
  const wizard = page.getByTestId('wizard');
  await wizard.getByRole('button', { name: '已經接好，下一步' }).click();
  await wizard.getByRole('button', { name: '已經燒好，下一步' }).click();

  await wizard.getByLabel('WiFi 名稱').fill('MyHome-2.4G');
  await wizard.getByLabel('WiFi 密碼').fill('super-secret-wifi');
  // 用 localhost 會被擋下。
  await wizard.getByLabel('伺服器位址').fill('localhost');
  await wizard.getByRole('button', { name: '寫入板子' }).click();
  await expect(page.getByRole('alert')).toContainText('板子連不到');
  await expect(page.getByText('虛擬板', { exact: true })).toBeVisible();

  await wizard.getByLabel('伺服器位址').fill(HOST);
  await shot(page, '23-連線設定');

  // 監看送往伺服器的請求：WiFi 密碼不可出現。
  const bodies: string[] = [];
  page.on('request', (r) => bodies.push(`${r.url()} ${r.postData() ?? ''}`));
  await wizard.getByRole('button', { name: '寫入板子' }).click();

  await expect(wizard.locator('[aria-current=step]')).toHaveText('上線');
  await expect(wizard).toContainText('等板子連上來');
  await expect(page.getByText('實體板', { exact: true })).toBeVisible();
  await expect(page.getByText('離線', { exact: true })).toBeVisible();
  await shot(page, '24-等待上線');

  expect(provision).toMatchObject({ ssid: 'MyHome-2.4G', password: 'super-secret-wifi', host: HOST, port: MQTT_PORT });
  expect(provision!.deviceId).toMatch(/^dev-/);
  expect(provision!.token.length).toBeGreaterThanOrEqual(40);
  expect(bodies.join('\n')).not.toContain('super-secret-wifi');
  expect(bodies.join('\n')).not.toContain(provision!.token);
});

test('板子連上來：完成；在網站操作，板子收到指令', async ({ page }) => {
  await openBoardTab(page);
  await expect(page.getByTestId('board-status')).toContainText('目前是實體板');
  await expect(page.getByTestId('board-status')).toContainText('離線');

  // 「板子」用剛才寫入的設定連上伺服器。
  const id = provision!.deviceId;
  board = mqtt.connect(`mqtt://127.0.0.1:${MQTT_PORT}`, {
    clientId: id,
    username: id,
    password: provision!.token,
    reconnectPeriod: 0,
    will: { topic: `iot/${id}/status`, payload: 'offline', qos: 1, retain: true },
  });
  board.on('message', (topic, payload) => received.push({ topic, payload: payload.toString() }));
  await new Promise<void>((resolve, reject) => {
    board!.once('connect', () => resolve());
    board!.once('error', reject);
  });
  await board.subscribeAsync([`iot/${id}/config`, `iot/${id}/cmd/+`, `iot/${id}/ota`], { qos: 1 });
  board.publish(`iot/${id}/hello`, JSON.stringify({ contractVersion: 1, firmware: '0.1.0', chip: 'esp32', components: ['relay'] }), { qos: 1 });

  await expect(page.getByTestId('board-status')).toContainText('在線');
  await expect(page.getByTestId('firmware-version')).toHaveText('0.1.0');
  await expect(page.getByTestId('board-status')).toContainText(HOST);
  await shot(page, '25-實體板在線');

  // 板子收到的設定就是在虛擬板上調好的那一份。
  await expect.poll(() => received.find((m) => m.topic.endsWith('/config'))?.payload).toBeTruthy();
  const config = JSON.parse(received.find((m) => m.topic.endsWith('/config'))!.payload);
  expect(config.components).toEqual([{ id: 'relay1', type: 'relay', pins: { signal: 26 }, options: { activeLow: true } }]);

  // 虛擬板時最後的狀態（開）有保留；在網站上關掉 → 板子收到指令 → 板子回報 → 畫面更新。
  await page.getByRole('tab', { name: '操作' }).click();
  const lamp = card(page, 'relay1');
  await expect(lamp.getByRole('heading')).toHaveText('車庫燈');
  await expect(lamp.getByTestId('relay-state')).toHaveText('開');
  await lamp.getByRole('switch').click();
  await expect.poll(() => received.find((m) => m.topic.endsWith('/cmd/relay1'))?.payload).toBeTruthy();
  const command = JSON.parse(received.find((m) => m.topic.endsWith('/cmd/relay1'))!.payload);
  expect(command).toMatchObject({ name: 'set', args: { on: false } });
  // 板子還沒回報前，畫面不會自己變。
  await expect(lamp.getByTestId('relay-state')).toHaveText('開');
  board.publish(`iot/${id}/state/relay1`, JSON.stringify({ on: false }), { qos: 1, retain: true });
  await expect(lamp.getByTestId('relay-state')).toHaveText('關');
  // 實體板沒有模擬控制。
  await expect(page.locator('.simbox')).toHaveCount(0);
});

test('無線更新：板子收到下載網址與雜湊', async ({ page }) => {
  await openBoardTab(page);
  await expect(page.getByTestId('board-status')).toContainText('有新的韌體 9.9.9（板子目前是 0.1.0）');
  await page.getByRole('button', { name: '無線更新韌體' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已通知板子更新到 9.9.9' })).toBeVisible();
  await shot(page, '26-無線更新');

  await expect.poll(() => received.find((m) => m.topic.endsWith('/ota'))?.payload).toBeTruthy();
  const ota = JSON.parse(received.find((m) => m.topic.endsWith('/ota'))!.payload);
  const origin = new URL(page.url());
  expect(ota).toEqual({
    // 網址用的是板子開通時的伺服器位址，板子才會接受。
    url: `http://${HOST}:${origin.port}/firmware/esp32/firmware.bin`,
    sha256: createHash('sha256').update('e2e-app-esp32').digest('hex'),
    version: '9.9.9',
  });
  // 該路徑上的檔案內容與雜湊相符。
  const bin = await page.request.get(`${origin.origin}/firmware/esp32/firmware.bin`);
  expect(createHash('sha256').update(await bin.body()).digest('hex')).toBe(ota.sha256);
});

test('切回虛擬板：實體板被中斷，裝置立刻恢復在線並接續狀態', async ({ page }) => {
  await openBoardTab(page);
  let closed = false;
  board!.once('close', () => (closed = true));
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '切回虛擬板' }).click();
  await expect(page.getByTestId('board-status')).toContainText('目前是虛擬板');
  await expect(page.getByText('在線', { exact: true })).toBeVisible();
  await expect.poll(() => closed).toBe(true);

  await page.getByRole('tab', { name: '操作' }).click();
  await expect(card(page, 'relay1').getByTestId('relay-state')).toHaveText('關');
  await card(page, 'relay1').getByRole('switch').click();
  await expect(card(page, 'relay1').getByTestId('relay-state')).toHaveText('開');

  // 舊權杖已作廢。
  const again = mqtt.connect(`mqtt://127.0.0.1:${MQTT_PORT}`, { clientId: provision!.deviceId, username: provision!.deviceId, password: provision!.token, reconnectPeriod: 0 });
  const result = await new Promise<string>((resolve) => {
    again.once('connect', () => resolve('connected'));
    again.once('error', () => resolve('rejected'));
  });
  again.end(true);
  expect(result).toBe('rejected');

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '刪除裝置' }).click();
  await expect(page.getByRole('heading', { name: '我的裝置' })).toBeVisible();
});
