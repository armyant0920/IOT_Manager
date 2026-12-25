import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { CONTRACT_VERSION } from '@iot/core';
import type { ServerConfig } from './config.js';

export interface HealthResponse {
  status: 'ok';
  contractVersion: number;
  uptimeSec: number;
}

export async function buildApp(
  config: Pick<ServerConfig, 'webDist'>,
  opts: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  const startedAt = Date.now();

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    contractVersion: CONTRACT_VERSION,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
  }));

  if (config.webDist !== undefined) {
    const root = resolve(config.webDist);
    if (!existsSync(root)) {
      throw new Error(`WEB_DIST 指向的目錄不存在：${root}`);
    }
    await app.register(fastifyStatic, { root });
    // 單頁應用：非 API 的未知路徑一律回傳 index.html，交給前端路由。
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found' });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found' }));
  }

  return app;
}
