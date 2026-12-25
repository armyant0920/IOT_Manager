// 圖示化接線：在圖上點選腳位接線 → 虛擬板立刻照新接線運作 → 到操作頁控制。
import { expect, test, type Page } from '@playwright/test';
import { card, createVirtualBoard, shot, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

const pin = (page: Page, label: string) => page.locator(`.diagram [data-pin="${label}"]`).first();
const wire = (page: Page, id: string) => page.locator(`.diagram [data-wire="${id}"]`);
const terminal = (page: Page, id: string) => page.locator(`.diagram [data-terminal="${id}"]`);
const guide = (page: Page, id: string) => page.locator(`[data-guide="${id}"]`);

async function openWiring(page: Page) {
  await signIn(page);
  await page.getByRole('link', { name: /陽台/ }).click();
  await page.getByRole('tab', { name: '接線' }).click();
  await expect(page.getByRole('group', { name: '接線圖' })).toBeVisible();
}

test('接線圖畫出整塊板子，點任何一支腳可以看白話說明', async ({ page }) => {
  await signIn(page);
  await createVirtualBoard(page, '陽台');
  await page.getByRole('tab', { name: '接線' }).click();

  await expect(page.locator('.diagram [data-pin]')).toHaveCount(38);
  await shot(page, '11-空的接線圖');

  await pin(page, '26').click();
  const info = page.getByTestId('pin-info');
  await expect(info.getByRole('heading')).toHaveText('標示「26」的腳');
  await expect(info).toContainText('USB 孔朝下擺放時，左邊由上往下數第 10 支');
  await expect(info).toContainText('控制繼電器');
  await expect(info).toContainText('目前沒有接任何元件');

  await pin(page, '12').click();
  await expect(info).toContainText('開機時這支腳必須是低電位');
  await pin(page, '5V').click();
  await expect(info).toContainText('5V 電源');
  await pin(page, '34').click();
  await expect(info).toContainText('只能讀取訊號');
  await shot(page, '12-腳位說明');
});

test('新增元件後在圖上選腳位：接錯會被擋下並說明原因', async ({ page }) => {
  await openWiring(page);
  await page.getByRole('button', { name: '＋ 接上元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: '繼電器' });
  await dialog.getByLabel('名稱（選填）').fill('澆水泵');
  await expect(dialog.getByLabel('代號')).toHaveValue('relay1');
  // 腳位留在「稍後在接線圖上點選」。
  await dialog.getByRole('button', { name: '到圖上選腳位' }).click();
  await expect(dialog).toBeHidden();

  const bar = page.getByRole('status').filter({ hasText: '請在圖上點選' });
  await expect(bar).toContainText('「澆水泵」的 IN');
  // 新元件已出現在圖上，訊號腳還沒接；電源與接地線已自動畫好。
  await expect(terminal(page, 'relay1/in')).toHaveClass(/open/);
  await expect(wire(page, 'relay1/vcc')).toHaveCount(1);
  await expect(wire(page, 'relay1/gnd')).toHaveCount(1);
  await expect(wire(page, 'relay1/in')).toHaveCount(0);
  await expect(pin(page, '26')).toHaveClass(/pick-ok/);
  await expect(pin(page, '34')).toHaveClass(/pick-error/);
  await expect(pin(page, '12')).toHaveClass(/pick-warning/);
  await shot(page, '13-在圖上選腳位');

  // 訊號線接到 5V 電源腳 → 擋下。
  await pin(page, '5V').click();
  await expect(page.getByRole('alert')).toContainText('5V 電源腳');
  await expect(page.getByRole('alert')).toContainText('燒壞');
  // 接到接地腳 → 擋下。
  await pin(page, 'GND').click();
  await expect(page.getByRole('alert')).toContainText('接地腳');
  // 只能輸入的腳 → 擋下。
  await pin(page, '34').click();
  await expect(page.getByRole('alert')).toContainText('只能讀取訊號');
  await shot(page, '14-接錯被擋下');
  await expect(wire(page, 'relay1/in')).toHaveCount(0);

  // 開機設定腳 → 提醒後讓使用者決定；這裡選擇換一支。
  await pin(page, '12').click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('開機');
  await shot(page, '15-要注意的腳');
  await confirm.getByRole('button', { name: '換一支腳' }).click();
  await expect(confirm).toBeHidden();
  await expect(bar).toBeVisible();

  // 選一支沒問題的腳 → 接上並儲存。
  await pin(page, '26').click();
  await expect(bar).toBeHidden();
  await expect(wire(page, 'relay1/in')).toHaveCount(1);
  await expect(terminal(page, 'relay1/in')).not.toHaveClass(/open/);

  // 逐步接線清單。
  await expect(guide(page, 'relay1')).toContainText('把「澆水泵」上標示 VCC 的腳，接到板子上標示「5V」的腳');
  await expect(guide(page, 'relay1')).toContainText('把「澆水泵」上標示 IN 的腳，接到板子上標示「26」的腳（左邊由上往下數第 10 支）');
  await expect(guide(page, 'relay1')).toContainText('市電');
  await expect(page.getByText('接線前先把板子的 USB 線拔掉')).toBeVisible();
});

test('取消選腳位：不會留下半成品', async ({ page }) => {
  await openWiring(page);
  await page.getByRole('button', { name: '＋ 接上元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: '蜂鳴器' });
  await dialog.getByRole('button', { name: '到圖上選腳位' }).click();
  await expect(page.locator('[data-diagram-component="buzzer1"]')).toHaveCount(1);
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.locator('[data-diagram-component="buzzer1"]')).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: '接線' }).click();
  await expect(page.locator('[data-diagram-component]')).toHaveCount(1);
});

test('也可以在表單直接選腳位；元件畫在它的腳那一側', async ({ page }) => {
  await openWiring(page);
  await page.getByRole('button', { name: '＋ 接上元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: '溫溼度感測器 DHT22' });
  await dialog.getByLabel('名稱（選填）').fill('陽台溫溼度');
  await dialog.locator('select[name=pin-data]').selectOption({ label: '標示 4' });
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('tab', { name: '接線' }).click();
  await expect(wire(page, 'dht221/out')).toHaveCount(1);
  // GPIO 4 在板子右側，26 在左側：兩個元件分列兩邊。
  const relayBox = await page.locator('[data-diagram-component="relay1"]').boundingBox();
  const dhtBox = await page.locator('[data-diagram-component="dht221"]').boundingBox();
  expect(relayBox!.x).toBeLessThan(dhtBox!.x);
  // 3.3V 的感測器，接線清單指示接 3V3。
  await expect(guide(page, 'dht221')).toContainText('接到板子上標示「3V3」的腳');
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, '16-接線圖');
});

test('改接到別支腳、改名', async ({ page }) => {
  await openWiring(page);

  // 電源線不需要自己接：點了會說明。
  await terminal(page, 'relay1/vcc').click();
  await expect(page.getByRole('status').filter({ hasText: '自動安排' })).toContainText('5V');

  // 點訊號接腳 → 進入選腳位；原本的 26 對自己來說仍可用，4 已被溫溼度感測器占用。
  await terminal(page, 'relay1/in').click();
  await expect(page.getByRole('status').filter({ hasText: '請在圖上點選' })).toBeVisible();
  await expect(pin(page, '26')).toHaveClass(/pick-ok/);
  await pin(page, '4').click();
  await expect(page.getByRole('alert')).toContainText('已經被「陽台溫溼度」使用');
  await pin(page, '27').click();
  await expect(guide(page, 'relay1')).toContainText('標示「27」的腳');
  await expect(guide(page, 'relay1')).not.toContainText('標示「26」的腳');

  await pin(page, '26').click();
  await expect(page.getByTestId('pin-info')).toContainText('目前沒有接任何元件');
  await pin(page, '27').click();
  await expect(page.getByTestId('pin-info')).toContainText('目前接著：澆水泵');

  // 改名。
  await page.getByRole('button', { name: '元件 澆水泵' }).click();
  const panel = page.getByTestId('selected-component');
  await panel.getByLabel('名稱').fill('抽水馬達');
  await panel.getByRole('button', { name: '儲存名稱' }).click();
  await expect(guide(page, 'relay1')).toContainText('把「抽水馬達」上標示 IN 的腳');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'test-results/screenshots/17-接線頁-完整.png', fullPage: true });
});

test('畫好的接線立刻可以操作：虛擬板照新接線運作', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: /陽台/ }).click();
  const pump = card(page, 'relay1');
  await expect(pump.getByRole('heading')).toHaveText('抽水馬達');
  await expect(pump).toContainText('腳位 27');
  await expect(pump.getByTestId('relay-state')).toHaveText('關');
  await pump.getByRole('switch').click();
  await expect(pump.getByTestId('relay-state')).toHaveText('開');

  const sensor = card(page, 'dht221');
  await expect(sensor.getByRole('heading')).toHaveText('陽台溫溼度');
  await sensor.getByLabel('dht221 模擬溫度').fill('33');
  await expect(sensor.getByTestId('temperature')).toHaveText('33.0 °C');
  await shot(page, '18-接好後操作');
});

test('換成別種板子：圖跟著變，USB 方向不同', async ({ page }) => {
  await signIn(page);
  await createVirtualBoard(page, '小板子', 'ESP32-C3 SuperMini');
  await page.getByRole('tab', { name: '接線' }).click();
  await expect(page.locator('.diagram [data-pin]')).toHaveCount(16);
  await pin(page, '8').click();
  await expect(page.getByTestId('pin-info')).toContainText('USB 孔朝上擺放時');
  await shot(page, '19-另一種板子');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('tab', { name: '操作' }).click();
  await page.getByRole('button', { name: '刪除裝置' }).click();
  await expect(page.getByRole('heading', { name: '我的裝置' })).toBeVisible();
});

test('從接線頁移除元件', async ({ page }) => {
  await openWiring(page);
  await page.getByRole('button', { name: '元件 陽台溫溼度' }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '移除這個元件' }).click();
  await expect(page.locator('[data-diagram-component="dht221"]')).toHaveCount(0);
  await expect(wire(page, 'dht221/out')).toHaveCount(0);
  await expect(page.locator('[data-diagram-component]')).toHaveCount(1);
});
