import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTRACT_VERSION } from '@iot/core';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createTestApp } from './helpers.js';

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
    expect(res.json()).toMatchObject({ error: 'not_found' });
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

  it('未知的 API 路徑不會回 index.html：未登入 401、登入後 404', async () => {
    const t = await createTestApp({ webDist: dir });
    const anonymous = await t.app.inject({ method: 'GET', url: '/api/nope' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ error: 'unauthenticated' });
    const loggedIn = await t.api('GET', '/api/nope');
    expect(loggedIn.status).toBe(404);
    expect(loggedIn.body).toMatchObject({ error: 'not_found' });
    await t.close();
  });

  it('目錄不存在時啟動失敗', async () => {
    await expect(buildApp({ webDist: join(dir, 'missing') })).rejects.toThrow(/WEB_DIST/);
  });
});

describe('loadConfig', () => {
  it('有預設值', () => {
    expect(loadConfig({ TZ: '' })).toEqual({
      host: '0.0.0.0',
      port: 3000,
      webDist: undefined,
      dbPath: 'data/iot-manager.db',
      mqttPort: 1883,
      firmwareDir: undefined,
      publicHost: undefined,
      extensionFile: undefined,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    });
    expect(loadConfig({ TZ: 'Asia/Taipei' }).timeZone).toBe('Asia/Taipei');
    expect(() => loadConfig({ TZ: 'Mars/Olympus' })).toThrow(/時區/);
    expect(loadConfig({ FIRMWARE_DIR: '/fw', PUBLIC_HOST: '192.168.1.10' })).toMatchObject({ firmwareDir: '/fw', publicHost: '192.168.1.10' });
    expect(loadConfig({ DATA_DIR: '/data' }).dbPath).toBe('/data/iot-manager.db');
    expect(loadConfig({ DB_PATH: '/x/y.db', DATA_DIR: '/data' }).dbPath).toBe('/x/y.db');
  });
  it('拒絕不合法的 PORT', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ PORT: '70000' })).toThrow();
    expect(() => loadConfig({ MQTT_PORT: '0' })).toThrow();
  });
});
