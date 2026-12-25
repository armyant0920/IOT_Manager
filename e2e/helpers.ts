import { mkdirSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

export const ADMIN = { username: 'admin', password: 'correct-horse-battery' };
export const SHOTS = 'test-results/screenshots';
mkdirSync(SHOTS, { recursive: true });

export const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });

/** 登入；若資料庫是全新的（這個測試檔單獨執行時），先建立管理者帳號。 */
export async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('帳號').fill(ADMIN.username);
  await page.getByLabel('密碼', { exact: true }).fill(ADMIN.password);
  const confirm = page.getByLabel('再輸入一次密碼');
  if (await confirm.isVisible()) {
    await confirm.fill(ADMIN.password);
    await page.getByRole('button', { name: '建立帳號' }).click();
  } else {
    await page.getByRole('button', { name: '登入' }).click();
  }
  await expect(page.getByRole('heading', { name: '我的裝置' })).toBeVisible();
}

export async function createVirtualBoard(page: Page, name: string, board = 'ESP32-DevKitC（38 腳）') {
  await page.getByRole('button', { name: /新增虛擬板/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('名稱').fill(name);
  await dialog.getByLabel('板子型號').selectOption({ label: board });
  await dialog.getByRole('button', { name: '建立' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

export const card = (page: Page, id: string) => page.locator(`[data-component="${id}"]`);
