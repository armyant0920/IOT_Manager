# 單一容器：伺服器同時提供 API、前端靜態檔，以及可供網頁燒錄與無線更新的韌體檔。

# ---------- 韌體 ----------
# 第一次建置要下載 ESP32 的編譯工具，需要幾分鐘；之後有快取。
FROM python:3.12-slim AS firmware
RUN pip install --no-cache-dir platformio
WORKDIR /src/firmware
COPY firmware/platformio.ini ./
COPY firmware/scripts scripts
COPY firmware/lib lib
COPY firmware/src src
RUN pio run

# ---------- 網站 ----------
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
COPY packages/mcp/package.json packages/mcp/
RUN pnpm install --frozen-lockfile
COPY contract contract
COPY packages packages
RUN pnpm build \
 && pnpm --filter @iot/server deploy --prod --legacy /out/server \
 && cp -r packages/server/dist /out/server/dist \
 && cp -r packages/server/drizzle /out/server/drizzle \
 && cp -r packages/web/dist /out/web \
 && mkdir -p /out/extension && cp packages/mcp/dist/iot-manager.mcpb /out/extension/
# 把韌體整理成伺服器提供的格式（manifest、各晶片的燒錄檔與更新檔）。
COPY scripts/package-firmware.mjs scripts/
COPY firmware/lib/iotcore/src/iot_device.h firmware/lib/iotcore/src/
COPY --from=firmware /src/firmware/.pio/build /fw-build
RUN node scripts/package-firmware.mjs /fw-build /out/firmware

FROM node:22-slim
ENV NODE_ENV=production PORT=3000 MQTT_PORT=1883 WEB_DIST=/app/web DATA_DIR=/data FIRMWARE_DIR=/app/firmware \
    EXTENSION_FILE=/app/extension/iot-manager.mcpb
WORKDIR /app
COPY --from=build /out/server/node_modules node_modules
COPY --from=build /out/server/dist dist
COPY --from=build /out/server/drizzle drizzle
COPY --from=build /out/web web
COPY --from=build /out/firmware firmware
COPY --from=build /out/extension extension
# 資料庫放在 /data（docker-compose 會掛上具名磁碟區）。
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000 1883
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
