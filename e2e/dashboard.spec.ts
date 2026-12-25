// 手機尺寸的完整操作流程。各步驟共用同一個資料庫，必須依序執行。
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const ADMIN = { username: 'admin', password: 'correct-horse-battery' };
const SHOTS = 'test-results/screenshots';
mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('帳號').fill(ADMIN.username);
  await page.getByLabel('密碼', { exact: true }).fill(ADMIN.password);
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('heading', { name: '我的裝置' })).toBeVisible();
}

async function addComponent(page: Page, opts: { type: string; id: string; pin: string; first?: boolean }) {
  await page.getByRole('button', { name: opts.first ? '接上第一個元件' : '＋ 接上元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: opts.type });
  await dialog.getByLabel('代號').fill(opts.id);
  await dialog.locator('select[name^=pin-]').selectOption({ label: `標示 ${opts.pin}` });
  return dialog;
}

const card = (page: Page, id: string) => page.locator(`[data-component="${id}"]`);

test('第一次使用：建立管理者帳號', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: '第一次使用：建立管理者帳號' })).toBeVisible();
  await shot(page, '01-首次設定');

  await page.getByLabel('帳號').fill(ADMIN.username);
  await page.getByLabel('密碼', { exact: true }).fill(ADMIN.password);
  await page.getByLabel('再輸入一次密碼').fill('something-else');
  await page.getByRole('button', { name: '建立帳號' }).click();
  await expect(page.getByRole('alert')).toHaveText('兩次輸入的密碼不一樣。');

  await page.getByLabel('再輸入一次密碼').fill(ADMIN.password);
  await page.getByRole('button', { name: '建立帳號' }).click();
  await expect(page.getByRole('heading', { name: '還沒有任何裝置' })).toBeVisible();
  await shot(page, '02-空的裝置清單');
});

test('新增虛擬板：立刻在線', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: '新增虛擬板' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名稱').fill('客廳');
  await dialog.getByLabel('板子型號').selectOption({ label: 'ESP32-DevKitC（38 腳）' });
  await shot(page, '03-新增虛擬板');
  await dialog.getByRole('button', { name: '建立' }).click();

  await expect(page).toHaveURL(/\/devices\/dev-[0-9a-f]+$/);
  await expect(page.getByRole('heading', { name: '客廳' })).toBeVisible();
  await expect(page.getByText('虛擬板', { exact: true })).toBeVisible();
  await expect(page.getByText('在線', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '這塊板子還沒接任何元件' })).toBeVisible();
});

test('接上繼電器並切換開關，狀態即時更新', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();

  const dialog = await addComponent(page, { type: '繼電器', id: 'lamp', pin: '26', first: true });
  // 防呆：只能輸入的腳不能選。
  await expect(dialog.locator('select[name=pin-signal] option', { hasText: '標示 34' })).toHaveJSProperty('disabled', true);
  await shot(page, '04-接上繼電器');
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(dialog).toBeHidden();

  const lamp = card(page, 'lamp');
  await expect(lamp.getByTestId('relay-state')).toHaveText('關');
  const toggle = lamp.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(lamp.getByTestId('relay-state')).toHaveText('開');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(lamp.getByTestId('relay-state')).toHaveText('關');
  await toggle.click();
  await expect(lamp.getByTestId('relay-state')).toHaveText('開');
});

test('接上感測器並模擬外界變化', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();

  await (await addComponent(page, { type: '溫溼度感測器 DHT22', id: 'room', pin: '4' })).getByRole('button', { name: '接上' }).click();
  const room = card(page, 'room');
  await expect(room.getByTestId('temperature')).toHaveText('25.0 °C');
  await room.getByLabel('room 模擬溫度').fill('31.5');
  await expect(room.getByTestId('temperature')).toHaveText('31.5 °C');
  await room.getByLabel('room 模擬溼度').fill('72');
  await expect(room.getByTestId('humidity')).toHaveText('72 %');

  await (await addComponent(page, { type: '開關／按鈕', id: 'door', pin: '27' })).getByRole('button', { name: '接上' }).click();
  const door = card(page, 'door');
  await expect(door.getByTestId('switch-state')).toHaveText('關');
  await door.getByRole('button', { name: /假裝/ }).click();
  await expect(door.getByTestId('switch-state')).toHaveText('開');

  await (await addComponent(page, { type: '類比感測器', id: 'soil', pin: '34' })).getByRole('button', { name: '接上' }).click();
  const soil = card(page, 'soil');
  await expect(soil.getByTestId('analog-percent')).toHaveText('50 %');
  await soil.getByLabel('soil 模擬讀值').fill('20');
  await expect(soil.getByTestId('analog-percent')).toHaveText('20 %');

  await (await addComponent(page, { type: '蜂鳴器', id: 'bell', pin: '25' })).getByRole('button', { name: '接上' }).click();
  const bell = card(page, 'bell');
  await bell.getByRole('button', { name: '響一聲' }).click();
  await expect(bell.getByTestId('buzzer-state')).toHaveText('響鈴中');
  await expect(bell.getByTestId('buzzer-state')).toHaveText('安靜');

  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, '05-裝置頁');
  await page.screenshot({ path: `${SHOTS}/06-裝置頁-完整.png`, fullPage: true });
});

test('接線防呆：要注意的腳給白話提醒，重複的代號被擋下', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();

  // 代號重複 → 伺服器拒絕，表單留著並顯示原因。
  let dialog = await addComponent(page, { type: '繼電器', id: 'lamp', pin: '32' });
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(dialog.getByRole('alert')).toContainText('尚未儲存');
  await expect(dialog.locator('ul.issues')).toContainText('重複');
  // 已被 lamp 用掉的 26 號腳不能再選。
  await expect(dialog.locator('select[name=pin-signal] option', { hasText: '標示 26' })).toHaveJSProperty('disabled', true);

  // 改用開機設定腳 → 當場提醒，仍可儲存。
  await dialog.getByLabel('代號').fill('fan');
  await expect(dialog.getByRole('alert')).toBeHidden();
  await dialog.locator('select[name=pin-signal]').selectOption({ label: '標示 12（要注意）' });
  await expect(dialog.locator('.notice.warning')).toContainText('開機');
  await shot(page, '07-接線防呆提醒');
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('list', { name: '接線提醒' })).toContainText('標示「12」的腳');
  await expect(card(page, 'fan')).toBeVisible();

  // 移除它。
  page.once('dialog', (d) => d.accept());
  await card(page, 'fan').getByRole('button', { name: '移除 fan' }).click();
  await expect(card(page, 'fan')).toBeHidden();
  dialog = page.getByRole('dialog');
  await expect(dialog).toBeHidden();
});

test('重新整理後仍登入，狀態都還在', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: '客廳' })).toBeVisible();
  await expect(card(page, 'lamp').getByTestId('relay-state')).toHaveText('開');
  await expect(card(page, 'room').getByTestId('temperature')).toHaveText('31.5 °C');
  await expect(card(page, 'door').getByTestId('switch-state')).toHaveText('開');
});

test('兩支手機同時開著：一邊操作，另一邊即時看到', async ({ page, browser }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();
  const other = await (await browser.newContext({ viewport: { width: 412, height: 915 } })).newPage();
  await other.goto(page.url());
  // 另一支手機沒登入 → 被導到登入頁。
  await expect(other).toHaveURL(/\/login$/);
  await other.getByLabel('帳號').fill(ADMIN.username);
  await other.getByLabel('密碼', { exact: true }).fill(ADMIN.password);
  await other.getByRole('button', { name: '登入' }).click();
  await other.getByRole('link', { name: /客廳/ }).click();
  await expect(card(other, 'lamp').getByTestId('relay-state')).toHaveText('開');

  await card(page, 'lamp').getByRole('switch').click();
  await expect(card(other, 'lamp').getByTestId('relay-state')).toHaveText('關');
  await card(other, 'room').getByLabel('room 模擬溫度').fill('18');
  await expect(card(page, 'room').getByTestId('temperature')).toHaveText('18.0 °C');
  await other.context().close();
});

test('裝置清單、登出與登入錯誤', async ({ page }) => {
  await login(page);
  const item = page.locator('[data-device]');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('客廳');
  await expect(item).toContainText('5 個元件');
  await expect(item).toContainText('在線');
  await shot(page, '08-裝置清單');

  await page.getByRole('button', { name: '登出' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel('帳號').fill(ADMIN.username);
  await page.getByLabel('密碼', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('alert')).toHaveText('帳號或密碼不正確。');
});

test('可安裝到主畫面：manifest 與 service worker', async ({ page, request }) => {
  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  const json = await manifest.json();
  expect(json.display).toBe('standalone');
  for (const icon of json.icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);

  await login(page);
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration()) !== undefined);
  // API 不可被 service worker 快取：回應必須來自伺服器。
  const sw = await request.get('/sw.js');
  expect(await sw.text()).toContain("startsWith('/api/')");
});

test('刪除裝置', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: /客廳/ }).click();
  const url = page.url();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '刪除裝置' }).click();
  await expect(page.getByRole('heading', { name: '還沒有任何裝置' })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('heading', { name: '找不到這台裝置' })).toBeVisible();
});
