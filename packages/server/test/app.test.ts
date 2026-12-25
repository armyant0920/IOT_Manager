import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@iot/core';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

describe('GET /api/health', () => {
  it('回報狀態與合約版本', async () => {
    const app = await buildApp({ webDist: undefined });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', contractVersion: CONTRACT_VERSION });
    await app.close();
  });
});

describe('未設定 WEB_DIST', () => {
  it('未知路徑回 404 JSON', async () => {
    const app = await buildApp({ webDist: undefined });
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    await app.close();
  });
});

describe('有設定 WEB_DIST', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'iot-web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>IOT</title>');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('提供靜態檔，且前端路由回退到 index.html', async () => {
    const app = await buildApp({ webDist: dir });
    for (const url of ['/', '/devices/abc']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('<title>IOT</title>');
    }
    await app.close();
  });

  it('未知的 API 路徑仍回 404，不回 index.html', async () => {
    const app = await buildApp({ webDist: dir });
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    await app.close();
  });

  it('目錄不存在時啟動失敗', async () => {
    await expect(buildApp({ webDist: join(dir, 'missing') })).rejects.toThrow(/WEB_DIST/);
  });
});

describe('loadConfig', () => {
  it('有預設值', () => {
    expect(loadConfig({})).toEqual({ host: '0.0.0.0', port: 3000, webDist: undefined });
  });
  it('拒絕不合法的 PORT', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ PORT: '70000' })).toThrow();
  });
});
