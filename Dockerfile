# 單一容器：伺服器同時提供 API 與前端靜態檔。
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile
COPY contract contract
COPY packages packages
RUN pnpm build \
 && pnpm --filter @iot/server deploy --prod --legacy /out/server \
 && cp -r packages/server/dist /out/server/dist \
 && cp -r packages/server/drizzle /out/server/drizzle \
 && cp -r packages/web/dist /out/web

FROM node:22-slim
ENV NODE_ENV=production PORT=3000 MQTT_PORT=1883 WEB_DIST=/app/web DATA_DIR=/data
WORKDIR /app
COPY --from=build /out/server/node_modules node_modules
COPY --from=build /out/server/dist dist
COPY --from=build /out/server/drizzle drizzle
COPY --from=build /out/web web
# 資料庫放在 /data（docker-compose 會掛上具名磁碟區）。
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000 1883
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
