// 自動化規則、通知與歷史圖表：全部用虛擬板驗證。
import { expect, test, type Page } from '@playwright/test';
import { card, createVirtualBoard, shot, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

async function addComponent(page: Page, type: string, name: string, pinSelect: string, pin: string, first = false) {
  await page.getByRole('button', { name: first ? '接上第一個元件' : '＋ 接上元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: type });
  await dialog.getByLabel('名稱（選填）').fill(name);
  await dialog.locator(`select[name=${pinSelect}]`).selectOption({ label: `標示 ${pin}` });
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(dialog).toBeHidden();
}

const rule = (page: Page, name: string) => page.locator(`[data-rule="${name}"]`);

test('準備一塊虛擬板：水泵、土壤、門', async ({ page }) => {
  await signIn(page);
  await createVirtualBoard(page, '陽台花園');
  await addComponent(page, '繼電器', '水泵', 'pin-signal', '26', true);
  await addComponent(page, '類比感測器', '土壤', 'pin-signal', '34');
  await addComponent(page, '開關／按鈕', '門', 'pin-signal', '27');
  await expect(card(page, 'analog1').getByTestId('analog-percent')).toHaveText('50 %');
});

test('用表單建立規則：土太乾就澆水，並即時看到白話說明', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: '規則' }).click();
  await expect(page.getByRole('heading', { name: '還沒有任何規則' })).toBeVisible();
  await page.getByRole('link', { name: '新增第一條規則' }).click();

  // 什麼都沒填就儲存 → 列出要修正的地方，不會送出。
  await page.getByRole('button', { name: '儲存' }).click();
  const todo = page.getByRole('list', { name: '還需要修正的地方' });
  await expect(todo).toContainText('請幫這條規則取個名稱');
  await expect(todo).toContainText('請至少加入一個要執行的動作');
  await expect(page).toHaveURL(/\/rules\/new$/);

  await page.getByLabel('名稱').fill('土太乾就澆水');
  await page.locator('select[name=trigger-target]').selectOption({ label: '陽台花園／土壤' });
  await page.locator('select[name=trigger-field]').selectOption({ label: '比例（0 到 1）' });
  await page.locator('select[name=trigger-op]').selectOption({ label: '低於' });
  await page.locator('input[name=trigger-value]').fill('0.3');

  await page.getByRole('button', { name: '＋ 控制元件' }).click();
  await page.locator('select[name=action-0-target]').selectOption({ label: '陽台花園／水泵' });
  await expect(page.locator('select[name=action-0-name]')).toHaveValue('set');
  await page.getByRole('button', { name: '＋ 等待' }).click();
  await page.locator('input[name=action-1-seconds]').fill('2');
  await page.getByRole('button', { name: '＋ 控制元件' }).click();
  await page.locator('select[name=action-2-target]').selectOption({ label: '陽台花園／水泵' });
  await page.locator('select[name=action-2-on]').selectOption({ label: '關閉' });
  await page.getByRole('button', { name: '＋ 通知我' }).click();
  await page.locator('input[name=action-3-message]').fill('已經幫陽台澆水');

  const sentence = '當「陽台花園」的「土壤」的比例（0 到 1）變得低於 0.3：打開「陽台花園」的「水泵」 → 等 2 秒 → 關閉「陽台花園」的「水泵」 → 通知「已經幫陽台澆水」';
  await expect(page.getByTestId('rule-preview')).toHaveText(sentence);
  await page.getByTestId('rule-preview').scrollIntoViewIfNeeded();
  await shot(page, '31-新增規則');

  await page.getByRole('button', { name: '儲存' }).click();
  await expect(page).toHaveURL(/\/rules$/);
  await expect(rule(page, '土太乾就澆水').getByTestId('rule-description')).toHaveText(sentence);
  await expect(rule(page, '土太乾就澆水').getByTestId('rule-last-run')).toContainText('還沒有執行過');
});

test('規則自己動起來：土壤變乾 → 水泵打開 → 兩秒後關閉 → 收到通知', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: /陽台花園/ }).click();
  const pump = card(page, 'relay1');
  await expect(pump.getByTestId('relay-state')).toHaveText('關');

  await card(page, 'analog1').getByLabel('analog1 模擬讀值').fill('20');
  await expect(pump.getByTestId('relay-state')).toHaveText('開');
  await shot(page, '32-規則觸發中');
  await expect(pump.getByTestId('relay-state')).toHaveText('關');
  // 通知的未讀數出現在下方選單。
  await expect(page.getByLabel('1 則未讀')).toBeVisible();

  // 一直很乾：不會重複澆水。
  await card(page, 'analog1').getByLabel('analog1 模擬讀值').fill('10');
  await page.waitForTimeout(600);
  await expect(pump.getByTestId('relay-state')).toHaveText('關');
  await expect(page.getByLabel('1 則未讀')).toBeVisible();

  await page.getByRole('link', { name: /通知/ }).click();
  const list = page.getByRole('list', { name: '通知列表' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('土太乾就澆水');
  await expect(list).toContainText('已經幫陽台澆水');
  await shot(page, '33-通知');
  await page.getByRole('button', { name: '全部標為已讀' }).click();
  await expect(page.getByLabel(/則未讀/)).toHaveCount(0);

  await page.getByRole('link', { name: '規則' }).click();
  await expect(rule(page, '土太乾就澆水').getByTestId('rule-last-run')).toContainText('（狀態變化）成功');
});

test('編輯規則、立即執行、停用', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: '規則' }).click();
  const item = rule(page, '土太乾就澆水');

  // 編輯：把等待改成 1 秒、加上時段條件與冷卻時間。原本的內容都有帶進表單。
  await item.getByRole('link', { name: '編輯' }).click();
  await expect(page.getByLabel('名稱')).toHaveValue('土太乾就澆水');
  await expect(page.locator('select[name=trigger-target]')).toHaveValue(/\/analog1$/);
  await expect(page.locator('input[name=trigger-value]')).toHaveValue('0.3');
  await expect(page.locator('select[name=action-2-on]')).toHaveValue('false');
  await page.locator('input[name=action-1-seconds]').fill('1');
  await page.getByRole('button', { name: '＋ 時段條件' }).click();
  await page.locator('input[name=condition-0-from]').fill('00:00');
  await page.locator('input[name=condition-0-to]').fill('00:00');
  await page.getByText('進階').click();
  await page.getByLabel('冷卻時間（秒）').fill('30');
  await expect(page.getByTestId('rule-preview')).toContainText('而且時間在 00:00 到 00:00 之間');
  await expect(page.getByTestId('rule-preview')).toContainText('等 1 秒');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(item.getByTestId('rule-description')).toContainText('等 1 秒');
  await expect(item.getByTestId('rule-last-run')).toContainText('冷卻 30 秒');

  // 立即執行一次。
  await item.getByRole('button', { name: '立即執行一次' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已執行完成' })).toBeVisible();
  await expect(item.getByTestId('rule-last-run')).toContainText('（手動）成功');
  await expect(page.getByLabel('1 則未讀')).toBeVisible();

  // 停用後，條件再成立也不會動作。
  const enabled = item.getByRole('switch', { name: '啟用 土太乾就澆水' });
  await expect(enabled).toHaveAttribute('aria-checked', 'true');
  await enabled.click();
  await expect(enabled).toHaveAttribute('aria-checked', 'false');
  await shot(page, '34-規則列表');
  await page.getByRole('link', { name: '裝置' }).click();
  await page.getByRole('link', { name: /陽台花園/ }).click();
  await card(page, 'analog1').getByLabel('analog1 模擬讀值').fill('80');
  await card(page, 'analog1').getByLabel('analog1 模擬讀值').fill('15');
  await page.waitForTimeout(600);
  await expect(card(page, 'relay1').getByTestId('relay-state')).toHaveText('關');
  await expect(page.getByLabel('1 則未讀')).toBeVisible();
});

test('事件觸發的規則，以及元件被移除後的提醒', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: '規則' }).click();
  await page.getByRole('link', { name: '＋ 新增規則' }).click();
  await page.getByLabel('名稱').fill('門一動就通知');
  await page.locator('select[name=trigger-type]').selectOption({ label: '元件發生事件時' });
  await page.locator('select[name=event-target]').selectOption({ label: '陽台花園／門' });
  await page.getByRole('button', { name: '＋ 通知我' }).click();
  await page.locator('input[name=action-0-message]').fill('門的狀態變了');
  await expect(page.getByTestId('rule-preview')).toHaveText('當「陽台花園」的「門」發生「狀態改變」：通知「門的狀態變了」');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(rule(page, '門一動就通知')).toBeVisible();

  await page.getByRole('link', { name: '裝置' }).click();
  await page.getByRole('link', { name: /陽台花園/ }).click();
  await card(page, 'switch1').getByRole('button', { name: /假裝/ }).click();
  await expect(page.getByLabel('2 則未讀')).toBeVisible();

  // 把「門」移除 → 規則列表提醒這條規則無法執行。
  page.once('dialog', (d) => d.accept());
  await card(page, 'switch1').getByRole('button', { name: '移除 switch1' }).click();
  await expect(card(page, 'switch1')).toBeHidden();
  await page.getByRole('link', { name: '規則' }).click();
  await expect(rule(page, '門一動就通知')).toContainText('這條規則現在無法執行');
  await expect(rule(page, '門一動就通知')).toContainText('（已不存在）');

  page.once('dialog', (d) => d.accept());
  await rule(page, '門一動就通知').getByRole('button', { name: '刪除 門一動就通知' }).click();
  await expect(rule(page, '門一動就通知')).toHaveCount(0);
});

test('定時規則：選時間與星期', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: '規則' }).click();
  await page.getByRole('link', { name: '＋ 新增規則' }).click();
  await page.getByLabel('名稱').fill('平日早上澆水');
  await page.locator('select[name=trigger-type]').selectOption({ label: '固定時間' });
  await page.locator('input[name=time-at]').fill('07:30');
  await page.getByLabel('週日').uncheck({ force: true });
  await page.getByLabel('週六').uncheck({ force: true });
  await page.getByRole('button', { name: '＋ 控制元件' }).click();
  await page.locator('select[name=action-0-target]').selectOption({ label: '陽台花園／水泵' });
  await page.locator('select[name=action-0-name]').selectOption({ label: '切換' });
  await expect(page.getByTestId('rule-preview')).toHaveText('週一到週五 07:30：切換「陽台花園」的「水泵」');
  await shot(page, '35-定時規則');
  await page.getByRole('button', { name: '儲存' }).click();
  await expect(rule(page, '平日早上澆水').getByTestId('rule-description')).toHaveText('週一到週五 07:30：切換「陽台花園」的「水泵」');
});

test('歷史圖表：數值與開關的變化，點一下顯示數值，可用表格檢視', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: /陽台花園/ }).click();
  const soil = card(page, 'analog1');
  await soil.getByRole('button', { name: '看歷史' }).click();
  const chart = soil.locator('[data-history=ratio]');
  await expect(chart.getByRole('img')).toBeVisible();
  // 類比感測器只畫比例，不重複畫原始讀值。
  await expect(soil.locator('[data-history]')).toHaveCount(1);
  await expect(chart.locator('path.line')).toHaveAttribute('d', /^M/);

  // 手機上用點的：點圖表靠右的位置，顯示最接近那個時間點的數值。
  const box = (await chart.getByRole('img').boundingBox())!;
  await chart.getByRole('img').click({ position: { x: box.width * 0.95, y: box.height / 2 } });
  await expect(chart.getByTestId('chart-hover')).toBeVisible();
  await expect(chart.getByTestId('chart-hover')).toContainText(/0\.\d+/);

  await chart.getByText(/以表格檢視/).click();
  await expect(chart.getByRole('table')).toContainText('比例（0 到 1）');
  await expect(chart.getByRole('row')).not.toHaveCount(1);

  await chart.getByRole('button', { name: '1 小時' }).click();
  await expect(chart.getByRole('button', { name: '1 小時' })).toHaveAttribute('aria-pressed', 'true');
  await expect(chart.getByRole('img')).toBeVisible();

  const pump = card(page, 'relay1');
  await pump.getByRole('button', { name: '看歷史' }).click();
  const pumpChart = pump.locator('[data-history=on]');
  await expect(pumpChart.getByRole('img')).toBeVisible();
  await expect(pumpChart).toContainText('開');
  await expect(pumpChart).toContainText('關');
  // 水泵先前被規則開過又關：圖上是有起伏的階梯線，不是單一個點。
  await expect(pumpChart.locator('path.line')).toHaveAttribute('d', /V/);
  await pumpChart.scrollIntoViewIfNeeded();
  await shot(page, '36-歷史圖表-開關');
  await chart.scrollIntoViewIfNeeded();
  await shot(page, '37-歷史圖表-數值');

  // 收尾：刪掉這塊板子，規則列表會提醒澆水規則已無法執行。
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '刪除裝置' }).click();
  await page.getByRole('link', { name: '規則' }).click();
  await expect(rule(page, '土太乾就澆水')).toContainText('這條規則現在無法執行');
});
