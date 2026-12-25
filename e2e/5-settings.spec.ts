// 設定頁：連線權杖、給 AI 的說明、匯入 AI 回覆的規則。
// 最後一個測試把「打包好的擴充套件」真的跑起來，用網頁上產生的權杖操作，確認網站即時看到結果。
import { expect, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { card, createVirtualBoard, shot, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });
let token = '';

test('產生連線權杖：只顯示一次；可作廢', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await page.getByRole('link', { name: '設定' }).click();
  await expect(page.getByRole('heading', { name: '讓 Claude 幫你操作' })).toBeVisible();

  await page.getByLabel('用途（方便你日後辨認）').fill('要作廢的');
  await page.getByRole('button', { name: '產生連線權杖' }).click();
  const shown = page.getByTestId('new-token');
  await expect(shown.locator('code')).toHaveText(/^iotm_[A-Za-z0-9_-]{40,}$/);
  const first = (await shown.locator('code').textContent())!;
  await shown.getByRole('button', { name: '複製權杖' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已複製權杖' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);
  await shot(page, '41-設定-連線權杖');

  // 重新整理後不再顯示權杖本身，只剩名稱。
  await page.reload();
  await expect(page.getByTestId('new-token')).toHaveCount(0);
  const list = page.getByRole('list', { name: '連線權杖' });
  await expect(list).toContainText('要作廢的');
  await expect(list).toContainText('還沒用過');
  expect(await page.content()).not.toContain(first);

  // 這組權杖可以用；作廢後立刻失效。
  const use = () => page.request.get('/api/devices', { headers: { authorization: `Bearer ${first}`, cookie: '' } });
  expect((await use()).status()).toBe(200);
  page.once('dialog', (d) => d.accept());
  await list.getByRole('button', { name: '作廢 要作廢的' }).click();
  await expect(list).toHaveCount(0);
  expect((await use()).status()).toBe(401);

  // 再產生一組，留給後面的測試用。
  await page.getByLabel('用途（方便你日後辨認）').fill('Claude 桌面版');
  await page.getByRole('button', { name: '產生連線權杖' }).click();
  token = (await page.getByTestId('new-token').locator('code').textContent())!;
});

test('複製給 AI 的說明，並把 AI 的回覆匯入成規則', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await createVirtualBoard(page, '書房');
  await page.getByRole('button', { name: '接上第一個元件' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('元件類型').selectOption({ label: '繼電器' });
  await dialog.getByLabel('名稱（選填）').fill('檯燈');
  await dialog.locator('select[name=pin-signal]').selectOption({ label: '標示 26' });
  await dialog.getByRole('button', { name: '接上' }).click();
  await expect(card(page, 'relay1')).toBeVisible();
  const deviceId = page.url().split('/').pop()!;

  await page.getByRole('link', { name: '設定' }).click();
  await page.getByRole('button', { name: '複製給 AI 的說明' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已複製給 AI 的說明' })).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('# IOT Manager 說明');
  expect(prompt).toContain(`## 書房（deviceId：\`${deviceId}\`）`);
  expect(prompt).toContain('`relay1`「檯燈」：繼電器（relay）');
  expect(prompt.trimEnd().endsWith('我的需求：')).toBe(true);

  // 貼上的內容沒有規則。
  const box = page.getByLabel('貼上 AI 的回覆');
  await box.fill('抱歉，我需要更多資訊才能幫你。');
  await page.getByRole('button', { name: '檢查' }).click();
  await expect(page.getByRole('list', { name: '匯入的問題' })).toContainText('找不到規則');

  // AI 用錯代號 → 指出問題，不會建立。
  const rule = (componentId: string) =>
    `好的，這是規則：\n\`\`\`json\n${JSON.stringify({ name: '晚上開檯燈', trigger: { type: 'time', at: '19:00', days: [0, 1, 2, 3, 4, 5, 6] }, actions: [{ type: 'command', deviceId, componentId, name: 'set', args: { on: true } }] }, null, 2)}\n\`\`\`\n需要調整再告訴我。`;
  await box.fill(rule('desk_lamp'));
  await page.getByRole('button', { name: '檢查' }).click();
  await expect(page.getByRole('list', { name: '匯入的問題' })).toContainText('「書房」上沒有元件「desk_lamp」');
  await expect(page.getByTestId('import-preview')).toHaveCount(0);

  // 正確的回覆 → 先看白話描述，確認後才建立。
  await box.fill(rule('relay1'));
  await page.getByRole('button', { name: '檢查' }).click();
  await expect(page.getByTestId('import-preview')).toContainText('「晚上開檯燈」會這樣運作：每天 19:00：打開「書房」的「檯燈」');
  await page.getByTestId('import-preview').scrollIntoViewIfNeeded();
  await shot(page, '42-匯入AI的規則');
  await page.getByRole('button', { name: '建立這條規則' }).click();
  await expect(page.getByRole('status').filter({ hasText: '已建立規則「晚上開檯燈」' })).toBeVisible();
  await page.getByRole('link', { name: '規則' }).click();
  await expect(page.locator('[data-rule="晚上開檯燈"]')).toContainText('每天 19:00：打開「書房」的「檯燈」');
});

test('擴充套件：用網頁產生的權杖連上來操作，網站即時看到結果', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: /書房/ }).click();
  const lamp = card(page, 'relay1');
  await expect(lamp.getByTestId('relay-state')).toHaveText('關');
  const deviceId = page.url().split('/').pop()!;

  // 以 Claude 桌面版執行擴充套件的方式啟動打包好的橋接程式。
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['packages/mcp/dist/iot-manager-mcp.mjs'],
      env: { ...process.env, IOT_MANAGER_URL: new URL(page.url()).origin, IOT_MANAGER_TOKEN: token } as Record<string, string>,
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return (result.content as { text: string }[]).map((c) => c.text).join('\n');
  };
  try {
    expect(await call('get_setup')).toContain('`relay1`「檯燈」：繼電器（relay）');

    // 「Claude」開燈 → 網頁上的開關跟著變。
    await call('send_command', { deviceId, componentId: 'relay1', name: 'set', args: { on: true } });
    await expect(lamp.getByTestId('relay-state')).toHaveText('開');

    // 「Claude」接上新元件 → 網頁不用重新整理就出現。
    const added = await call('add_component', { deviceId, type: 'dht22', name: '書房溫溼度' });
    expect(added).toContain('由系統自動挑選');
    await expect(card(page, 'dht221').getByRole('heading')).toHaveText('書房溫溼度');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, '43-擴充套件操作後');

    // 不開放的操作：連工具都沒有；直接打 API 也會被拒絕。
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain('delete_device');
    const direct = await page.request.delete(`/api/devices/${deviceId}`, { headers: { authorization: `Bearer ${token}`, cookie: '' } });
    expect(direct.status()).toBe(403);
    expect((await direct.json()).message).toContain('只能由你本人');
  } finally {
    await client.close();
  }

  // 設定頁顯示這組權杖用過了。
  await page.getByRole('link', { name: '設定' }).click();
  await expect(page.getByRole('list', { name: '連線權杖' })).toContainText('上次使用');
});
