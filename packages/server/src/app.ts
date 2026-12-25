import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { BOARDS, COMPONENTS, CONTRACT_VERSION, PIN_FLAGS, getBoard, toWokwiDiagram } from '@iot/core';
import { AuthService, SESSION_COOKIE, SESSION_TTL_MS, type SessionUser } from './auth.js';
import { startBroker, type Broker } from './broker.js';
import type { ServerConfig } from './config.js';
import { openDb } from './db/index.js';
import { DeviceService } from './devices.js';
import { ApiError } from './errors.js';
import { loadFirmware } from './firmware.js';
import { HistoryService } from './history.js';
import { Hub } from './hub.js';
import { NotificationService, type PushSender } from './notifications.js';
import { RuleEngine } from './rules.js';
import { VirtualRunner } from './virtual-runner.js';

export interface HealthResponse {
  status: 'ok';
  contractVersion: number;
  uptimeSec: number;
}

export type AppConfig = Partial<Pick<ServerConfig, 'webDist' | 'dbPath' | 'mqttPort' | 'host' | 'port' | 'firmwareDir' | 'publicHost' | 'timeZone' | 'extensionFile'>>;

declare module 'fastify' {
  interface FastifyInstance {
    broker: Broker;
    devices: DeviceService;
    rules: RuleEngine;
    notifications: NotificationService;
    history: HistoryService;
  }
  interface FastifyRequest {
    user: SessionUser | undefined;
  }
}

/** 不需登入就能呼叫的 API。 */
const PUBLIC_API = new Set(['/api/health', '/api/auth/status', '/api/auth/setup', '/api/auth/login', '/api/auth/logout']);

/** 用連線權杖時不開放的操作。 */
const TOKEN_FORBIDDEN: { method: string; path: RegExp }[] = [
  { method: 'DELETE', path: /^\/api\/devices\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/devices\/[^/]+\/runtime$/ },
  { method: 'POST', path: /^\/api\/devices\/[^/]+\/ota$/ },
  { method: 'GET', path: /^\/api\/tokens$/ },
  { method: 'POST', path: /^\/api\/tokens$/ },
  { method: 'DELETE', path: /^\/api\/tokens\/[^/]+$/ },
  { method: 'POST', path: /^\/api\/push\/subscriptions$/ },
  { method: 'DELETE', path: /^\/api\/push\/subscriptions$/ },
];

const ID_PARAM = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,32}$' } as const;
const credentialsBody = {
  type: 'object',
  required: ['username', 'password'],
  additionalProperties: false,
  properties: {
    username: { type: 'string', minLength: 1, maxLength: 64 },
    password: { type: 'string', minLength: 8, maxLength: 256 },
  },
} as const;

export async function buildApp(
  config: AppConfig = {},
  opts: { logger?: boolean; pushSender?: PushSender } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  const startedAt = Date.now();
  const firmware = loadFirmware(config.firmwareDir);
  const httpPort = config.port ?? 3000;

  const dbHandle = openDb(config.dbPath ?? ':memory:');
  const hub = new Hub();
  const auth = new AuthService(dbHandle.db);
  const devices = new DeviceService(dbHandle.db, hub);
  const broker = await startBroker(devices, {
    host: config.host ?? '127.0.0.1',
    port: config.mqttPort ?? null,
    log: app.log,
  });
  await devices.attach(broker);
  const virtual = new VirtualRunner(devices, broker, hub, app.log);
  await virtual.start();
  const notifications = new NotificationService(dbHandle.db, hub, opts.pushSender);
  const history = new HistoryService(dbHandle.db, hub);
  history.start();
  const rules = new RuleEngine(dbHandle.db, devices, hub, notifications, config.timeZone ?? 'UTC');
  rules.start();
  app.decorate('broker', broker);
  app.decorate('devices', devices);
  app.decorate('rules', rules);
  app.decorate('notifications', notifications);
  app.decorate('history', history);
  app.addHook('onClose', async () => {
    rules.stop();
    history.stop();
    virtual.stop();
    await broker.close();
    dbHandle.close();
  });

  await app.register(fastifyCookie);
  await app.register(fastifyWebsocket);

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.statusCode).send({ error: err.code, message: err.message, issues: err.issues });
    }
    if (err instanceof Error && 'validation' in err) {
      return reply.code(400).send({ error: 'bad_request', message: `請求內容不正確：${err.message}` });
    }
    const status = typeof err === 'object' && err !== null && 'statusCode' in err ? Number(err.statusCode) : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: '請求內容不正確。' });
    }
    app.log.error(err);
    return reply.code(500).send({ error: 'internal', message: '伺服器發生錯誤。' });
  });

  app.decorateRequest('user', undefined);
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (!path.startsWith('/api/')) return;
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    req.user = bearer !== undefined ? auth.userForApiToken(bearer) : auth.userForToken(req.cookies[SESSION_COOKIE]);
    if (!req.user && !PUBLIC_API.has(path)) {
      return reply.code(401).send({
        error: 'unauthenticated',
        message: bearer !== undefined ? '連線權杖無效或已被作廢。請到網站的「設定」重新產生，並更新擴充套件的設定。' : '請先登入。',
      });
    }
    // 連線權杖是給 AI 助理用的：牽涉實體硬體、憑證或無法復原的操作，一律要本人在網站上做。
    if (req.user?.via === 'token' && TOKEN_FORBIDDEN.some((rule) => rule.method === req.method && rule.path.test(path))) {
      return reply.code(403).send({ error: 'needs_owner', message: '這個操作只能由你本人在 IOT Manager 網站上進行，AI 助理不能代為執行。' });
    }
  });

  const setSession = (req: FastifyRequest, reply: FastifyReply, token: string) =>
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: req.protocol === 'https',
      maxAge: SESSION_TTL_MS / 1000,
    });

  // ---------- 公開 ----------

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    contractVersion: CONTRACT_VERSION,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
  }));

  app.get('/api/auth/status', async (req) => ({
    setupRequired: auth.setupRequired(),
    authenticated: req.user !== undefined,
    username: req.user?.username ?? null,
  }));

  app.post<{ Body: { username: string; password: string } }>(
    '/api/auth/setup',
    { schema: { body: credentialsBody } },
    async (req, reply) => {
      const { token, user } = await auth.setup(req.body.username, req.body.password);
      setSession(req, reply, token);
      return reply.code(201).send({ username: user.username });
    },
  );

  app.post<{ Body: { username: string; password: string } }>(
    '/api/auth/login',
    { schema: { body: { ...credentialsBody, properties: { ...credentialsBody.properties, password: { type: 'string', minLength: 1, maxLength: 256 } } } } },
    async (req, reply) => {
      const { token, user } = await auth.login(req.body.username, req.body.password, req.ip);
      setSession(req, reply, token);
      return { username: user.username };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) auth.logout(token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ---------- 需登入 ----------

  // 連線權杖：給 Claude 桌面版的擴充套件使用。
  app.get('/api/tokens', async () => ({ tokens: auth.listApiTokens() }));
  app.post<{ Body: { name: string } }>(
    '/api/tokens',
    { schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1, maxLength: 40 } } } } },
    async (req, reply) => {
      const { token, view } = auth.createApiToken(req.user!.id, req.body.name.trim() || '未命名');
      return reply.code(201).send({ token, view });
    },
  );
  // Claude 桌面版的擴充套件：由這台伺服器自己提供下載，版本一定和伺服器相符。
  const extensionAvailable = config.extensionFile !== undefined && existsSync(config.extensionFile);
  app.get('/api/extension/info', async () => ({ available: extensionAvailable }));
  app.get('/api/extension', async (_req, reply) => {
    if (!extensionAvailable) throw new ApiError(404, 'no_extension', '這台伺服器上沒有擴充套件檔。');
    return reply
      .header('content-disposition', 'attachment; filename="iot-manager.mcpb"')
      .type('application/octet-stream')
      .send(readFileSync(config.extensionFile!));
  });

  app.delete<{ Params: { id: number } }>(
    '/api/tokens/:id',
    { schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } } } },
    async (req, reply) => {
      if (!auth.revokeApiToken(req.params.id)) throw new ApiError(404, 'not_found', '找不到這個連線權杖。');
      return reply.code(204).send();
    },
  );

  app.get('/api/catalog', async () => ({
    contractVersion: CONTRACT_VERSION,
    boards: BOARDS,
    components: COMPONENTS,
    pinFlags: PIN_FLAGS,
  }));

  app.get('/api/devices', async () => ({ devices: devices.list() }));

  app.post<{ Body: { name: string; boardId: string; id?: string } }>(
    '/api/devices',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'boardId'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 64 },
            boardId: { type: 'string', minLength: 1, maxLength: 40 },
            id: { type: 'string', minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (req, reply) => reply.code(201).send({ device: await devices.create(req.body) }),
  );

  const idParams = { type: 'object', required: ['id'], properties: { id: ID_PARAM } } as const;
  type IdParams = { Params: { id: string } };

  app.get<IdParams>('/api/devices/:id', { schema: { params: idParams } }, async (req) => ({
    device: devices.get(req.params.id),
  }));

  app.patch<IdParams & { Body: { name?: string; boardId?: string } }>(
    '/api/devices/:id',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 64 },
            boardId: { type: 'string', minLength: 1, maxLength: 40 },
          },
        },
      },
    },
    async (req) => devices.update(req.params.id, req.body),
  );

  app.delete<IdParams>('/api/devices/:id', { schema: { params: idParams } }, async (req, reply) => {
    await devices.remove(req.params.id);
    return reply.code(204).send();
  });

  app.put<IdParams & { Body: { components: unknown; labels?: Record<string, unknown> } }>(
    '/api/devices/:id/config',
    {
      schema: {
        params: idParams,
        // 元件內容交給 @iot/core 驗證，才能回傳白話的問題清單。
        body: { type: 'object', required: ['components'], properties: { components: {}, labels: { type: 'object' } } },
      },
    },
    async (req) => devices.setConfig(req.params.id, req.body.components, req.body.labels),
  );

  app.post<IdParams & { Body: { runtime: 'virtual' | 'real'; host?: string } }>(
    '/api/devices/:id/runtime',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['runtime'],
          additionalProperties: false,
          properties: {
            runtime: { type: 'string', enum: ['virtual', 'real'] },
            // 板子將用來連到伺服器的位址（開通時由使用者確認）。
            host: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9.-]+$' },
          },
        },
      },
    },
    async (req) => devices.setRuntime(req.params.id, req.body.runtime, req.body.host),
  );

  app.post<{ Params: { id: string; componentId: string }; Body: { name: string; args?: Record<string, unknown> } }>(
    '/api/devices/:id/components/:componentId/commands',
    {
      schema: {
        params: { type: 'object', required: ['id', 'componentId'], properties: { id: ID_PARAM, componentId: ID_PARAM } },
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1, maxLength: 32 }, args: { type: 'object' } },
        },
      },
    },
    async (req, reply) =>
      reply.code(202).send(await devices.sendCommand(req.params.id, req.params.componentId, req.body.name, req.body.args ?? {})),
  );

  // 模擬外界變化（按下按鈕、溫度改變）。只有虛擬板可用。
  app.post<{ Params: { id: string; componentId: string }; Body: { values: Record<string, unknown> } }>(
    '/api/devices/:id/components/:componentId/simulate',
    {
      schema: {
        params: { type: 'object', required: ['id', 'componentId'], properties: { id: ID_PARAM, componentId: ID_PARAM } },
        body: { type: 'object', required: ['values'], additionalProperties: false, properties: { values: { type: 'object' } } },
      },
    },
    async (req) => {
      virtual.setInput(req.params.id, req.params.componentId, req.body.values);
      return { ok: true };
    },
  );

  app.get<IdParams & { Querystring: { limit?: number } }>(
    '/api/devices/:id/events',
    {
      schema: {
        params: idParams,
        querystring: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 500, default: 50 } } },
      },
    },
    async (req) => ({ events: devices.listEvents(req.params.id, req.query.limit ?? 50) }),
  );

  app.get('/api/firmware', async () => ({
    available: firmware !== undefined,
    version: firmware?.version ?? null,
    chips: Object.keys(firmware?.chips ?? {}),
  }));

  app.get('/api/server-info', async () => ({
    mqttPort: broker.port,
    publicHost: config.publicHost ?? null,
    addresses: Object.values(networkInterfaces())
      .flatMap((list) => list ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal)
      .map((a) => a.address),
  }));

  app.post<IdParams>('/api/devices/:id/ota', { schema: { params: idParams } }, async (req, reply) =>
    reply.code(202).send(await devices.sendOta(req.params.id, firmware, httpPort, config.publicHost)),
  );

  // ---------- 歷史 ----------
  app.get<{ Params: { id: string; componentId: string }; Querystring: { field: string; hours?: number } }>(
    '/api/devices/:id/components/:componentId/history',
    {
      schema: {
        params: { type: 'object', required: ['id', 'componentId'], properties: { id: ID_PARAM, componentId: ID_PARAM } },
        querystring: {
          type: 'object',
          required: ['field'],
          properties: { field: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_]{0,31}$' }, hours: { type: 'number', minimum: 0.1, maximum: 720, default: 24 } },
        },
      },
    },
    async (req) => {
      devices.get(req.params.id);
      return { points: history.query(req.params.id, req.params.componentId, req.query.field, req.query.hours ?? 24) };
    },
  );

  // ---------- 規則 ----------
  const ruleParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^rule-[0-9a-f]{10}$' } } } as const;
  const ruleBody = { type: 'object' } as const; // 內容交給 @iot/core 的 validateRule，才能回傳白話的問題。

  app.get('/api/rules', async () => ({ rules: rules.list(), timeZone: rules.timeZone }));
  app.post<{ Body: unknown }>('/api/rules', { schema: { body: ruleBody } }, async (req, reply) => reply.code(201).send({ rule: rules.create(req.body) }));
  app.put<IdParams & { Body: unknown }>('/api/rules/:id', { schema: { params: ruleParams, body: ruleBody } }, async (req) => ({
    rule: rules.update(req.params.id, req.body),
  }));
  app.delete<IdParams>('/api/rules/:id', { schema: { params: ruleParams } }, async (req, reply) => {
    rules.remove(req.params.id);
    return reply.code(204).send();
  });
  app.post<IdParams>('/api/rules/:id/run', { schema: { params: ruleParams } }, async (req) => ({ run: await rules.runNow(req.params.id) }));
  app.get<IdParams>('/api/rules/:id/runs', { schema: { params: ruleParams } }, async (req) => ({ runs: rules.runs(req.params.id) }));

  // ---------- 通知 ----------
  app.get('/api/notifications', async () => notifications.list());
  app.post('/api/notifications/read', async () => {
    notifications.markAllRead();
    return { ok: true };
  });
  app.get('/api/push/key', async () => ({ publicKey: notifications.pushKeys().publicKey, subscriptions: notifications.subscriptionCount() }));
  app.post<{ Body: { subscription: { endpoint: string } } }>(
    '/api/push/subscriptions',
    {
      schema: {
        body: {
          type: 'object',
          required: ['subscription'],
          properties: {
            subscription: {
              type: 'object',
              required: ['endpoint', 'keys'],
              properties: {
                endpoint: { type: 'string', pattern: '^https://', maxLength: 1000 },
                keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: { type: 'string', maxLength: 200 }, auth: { type: 'string', maxLength: 200 } } },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      notifications.subscribe(req.body.subscription);
      return reply.code(201).send({ ok: true });
    },
  );
  app.delete<{ Body: { endpoint: string } }>(
    '/api/push/subscriptions',
    { schema: { body: { type: 'object', required: ['endpoint'], properties: { endpoint: { type: 'string', maxLength: 1000 } } } } },
    async (req, reply) => {
      notifications.unsubscribe(req.body.endpoint);
      return reply.code(204).send();
    },
  );

  // 下載 Wokwi 模擬檔（diagram.json）：把目前的接線帶到 wokwi.com，用真正的韌體模擬。
  app.get<IdParams>('/api/devices/:id/wokwi', { schema: { params: idParams } }, async (req, reply) => {
    const device = devices.get(req.params.id);
    const board = getBoard(device.boardId);
    const result = board
      ? toWokwiDiagram(board, device.config.components)
      : ({ ok: false, reason: `找不到板子「${device.boardId}」的定義。` } as const);
    if (!result.ok) throw new ApiError(422, 'wokwi_unsupported', result.reason);
    return reply
      .header('content-disposition', 'attachment; filename="diagram.json"')
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(result.diagram, null, 2));
  });

  // 即時推播。onRequest 已擋掉未登入的連線。
  app.get('/api/ws', { websocket: true }, (socket) => {
    const unsubscribe = hub.subscribe((message) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    });
    socket.on('close', unsubscribe);
    socket.on('error', unsubscribe);
  });

  // ---------- 韌體檔 ----------
  // 不需登入：板子做無線更新時沒有登入身分，而且韌體本身不含任何機密（權杖是開通時才寫進板子的）。
  if (config.firmwareDir !== undefined && firmware !== undefined) {
    await app.register(fastifyStatic, { root: resolve(config.firmwareDir), prefix: '/firmware/', decorateReply: false });
  }

  // ---------- 前端 ----------

  if (config.webDist !== undefined) {
    const root = resolve(config.webDist);
    if (!existsSync(root)) {
      await app.close();
      throw new Error(`WEB_DIST 指向的目錄不存在：${root}`);
    }
    await app.register(fastifyStatic, { root });
    // 單頁應用：非 API 的未知路徑一律回傳 index.html，交給前端路由。
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found', message: '找不到這個網址。' });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: '找不到這個網址。' }));
  }

  return app;
}
