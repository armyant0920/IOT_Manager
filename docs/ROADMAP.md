# 進度

里程碑定義見 [`PLAN.md`](PLAN.md) 第 7 節。每項完成後打勾；需要實體硬體或外部帳號才能驗證的標「待人工驗收」。

## M0 地基

- [x] 舊的 MVC 專案移到 `legacy/`
- [x] pnpm monorepo：`packages/core`、`packages/server`、`packages/web`，TypeScript strict、ESLint
- [x] `contract/mqtt-topics.json` 與檢查／產生腳本（`scripts/contract.mjs`）
- [x] `packages/core`：主題組裝與解析，含測試
- [x] `packages/server`：Fastify、`/api/health`、提供前端靜態檔，含測試
- [x] `packages/web`：Vue 3 + Vite，顯示伺服器狀態，含測試
- [x] `firmware/`：PlatformIO 專案（esp32、esp32s3、esp32c3）、`iotcore` 函式庫與主機端測試
- [x] `scripts/verify.sh`：一鍵檢查（8 步）
- [x] `Dockerfile` 與 `docker-compose.yml`
- [x] `CLAUDE.md`、`README.md`
- [x] GitHub Actions：`verify`、`firmware`、`docker` 三個 job 全部通過（run 51717058163）

## M1 合約 + 平台核心

- [ ] 元件 schema：relay、switch、dht22、analog、buzzer（`contract/components/`）
- [ ] 板子目錄：ESP32-DevKitC（30/38 腳）、ESP32-S3-DevKitC、ESP32-C3（`contract/boards/`），含結構驗證
- [ ] `packages/core`：元件與板子的型別、設定驗證
- [ ] 資料庫（SQLite + Drizzle）與 migration
- [ ] 登入（單一使用者起步）
- [ ] 內嵌 MQTT broker（Aedes）、每台裝置獨立權杖、ACL（裝置只能碰自己的主題）
- [ ] 裝置資料模型：設定屬於裝置紀錄而非硬體，執行方式（虛擬／實體）可切換（為 PLAN 第 5 節「從虛擬板到實體板」鋪路）
- [ ] 裝置註冊、報到、上線／離線狀態
- [ ] 下發設定、接收狀態與事件、下指令的 API
- [ ] WebSocket 即時推播
- [ ] 整合測試：測試用 MQTT 客戶端扮演裝置，走完 報到→收設定→回報狀態→收指令
- [ ] 刪除 `legacy/`

## M2 虛擬裝置 + 儀表板

（開工時展開）

## M3 接線畫布 + 防呆

（開工時展開）

## M4 通用韌體 v1

（開工時展開）

## M5 上實機

（開工時展開）

## M6 排程與規則

（開工時展開）

## M7 元件擴充

（開工時展開）

## 變更紀錄

- 2026-12-25：M0。TypeScript 釘在 6.x（工具鏈尚不支援 7）。
