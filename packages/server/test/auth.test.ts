import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { hashPassword, hashToken, tokenMatches, verifyPassword } from '../src/secrets.js';
import { ADMIN } from './helpers.js';

let app: FastifyInstance;
afterEach(() => app?.close());

const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

describe('首次設定與登入', () => {
  it('走完 設定 → 登出 → 登入 的流程', async () => {
    app = await buildApp();
    let res = await app.inject({ url: '/api/auth/status' });
    expect(res.json()).toEqual({ setupRequired: true, authenticated: false, username: null });

    res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    expect(res.statusCode).toBe(201);
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = cookieOf(res);

    res = await app.inject({ url: '/api/auth/status', headers: { cookie } });
    expect(res.json()).toEqual({ setupRequired: false, authenticated: true, username: 'admin' });

    res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    // 登出後舊 cookie 立即失效。
    res = await app.inject({ url: '/api/devices', headers: { cookie } });
    expect(res.statusCode).toBe(401);

    res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(res.statusCode).toBe(200);
    res = await app.inject({ url: '/api/devices', headers: { cookie: cookieOf(res) } });
    expect(res.statusCode).toBe(200);
  });

  it('已設定過就不能再設定', async () => {
    app = await buildApp();
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'evil', password: 'another-password' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('already_setup');
  });

  it('密碼太短會被拒絕', async () => {
    app = await buildApp();
    const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'short' } });
    expect(res.statusCode).toBe(400);
  });

  it('帳號或密碼錯誤回 401，且不透露是哪一個錯', async () => {
    app = await buildApp();
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    const wrongPassword = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'wrong-password' } });
    const wrongUser = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nobody', password: ADMIN.password } });
    expect(wrongPassword.statusCode).toBe(401);
    expect(wrongUser.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(wrongUser.json());
  });

  it('連續失敗 5 次後暫時鎖住，連正確密碼也不行', async () => {
    app = await buildApp();
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'wrong-password' } });
      expect(res.statusCode).toBe(401);
    }
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(res.statusCode).toBe(429);
  });
});

describe('存取控制', () => {
  it('未登入時，受保護的 API 一律 401', async () => {
    app = await buildApp();
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: ADMIN });
    const cases: [string, string][] = [
      ['GET', '/api/devices'],
      ['POST', '/api/devices'],
      ['GET', '/api/devices/x'],
      ['DELETE', '/api/devices/x'],
      ['PUT', '/api/devices/x/config'],
      ['POST', '/api/devices/x/runtime'],
      ['POST', '/api/devices/x/components/y/commands'],
      ['GET', '/api/devices/x/events'],
      ['GET', '/api/catalog'],
      ['GET', '/api/ws'],
      ['GET', '/api/does-not-exist'],
    ];
    for (const [method, url] of cases) {
      const res = await app.inject({ method: method as 'GET', url });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
    const forged = await app.inject({ url: '/api/devices', headers: { cookie: 'iot_session=forged' } });
    expect(forged.statusCode).toBe(401);
  });

  it('健康檢查不需登入', async () => {
    app = await buildApp();
    expect((await app.inject({ url: '/api/health' })).statusCode).toBe(200);
  });
});

describe('secrets', () => {
  it('密碼雜湊可驗證，且每次的鹽不同', async () => {
    const a = await hashPassword('hunter2-hunter2');
    const b = await hashPassword('hunter2-hunter2');
    expect(a).not.toBe(b);
    expect(a).not.toContain('hunter2');
    expect(await verifyPassword('hunter2-hunter2', a)).toBe(true);
    expect(await verifyPassword('hunter3-hunter3', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('權杖比對', () => {
    expect(tokenMatches('abc', hashToken('abc'))).toBe(true);
    expect(tokenMatches('abd', hashToken('abc'))).toBe(false);
  });
});
