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

- [x] 元件定義：relay、switch、dht22、analog、buzzer（`contract/components/`）
- [x] 板子目錄：ESP32-DevKitC（38 腳）、ESP32 DevKit V1（30 腳）、ESP32-S3-DevKitC-1、ESP32-C3-DevKitM-1、ESP32-C3 SuperMini（`contract/boards/`），含結構與一致性驗證
- [x] `packages/core`：元件與板子的型別、設定驗證（白話錯誤訊息）、指令／狀態／事件驗證、MQTT 權限規則
- [x] 資料庫（SQLite + Drizzle）與 migration
- [x] 登入：首次設定建立管理者、cookie 連線階段、登入失敗鎖定
- [x] 內嵌 MQTT broker（Aedes）、每台裝置獨立權杖、ACL（裝置只能碰自己的主題）
- [x] 裝置資料模型：設定屬於裝置紀錄而非硬體，執行方式（虛擬／實體）可切換
- [x] 裝置註冊、報到、上線／離線狀態
- [x] 下發設定、接收狀態與事件、下指令的 API
- [x] WebSocket 即時推播
- [x] 整合測試：測試用 MQTT 客戶端扮演裝置，走完 報到→收設定→回報狀態→收指令
- [x] 刪除 `legacy/`
- [x] GitHub Actions 三個 job 通過（run 51723631565）

待人工驗收（不影響 M1 完成，M5 上實機時一併確認）：

- 板子目錄的腳位資料是依官方文件與常見相容板整理的，尚未對照實體板。驗收方式：拿實體板對照
  `contract/boards/<id>.json`，確認每一側由上到下的標示（`label`）與順序一致；相容板常有差異，不一致就新增一個板子檔。

M1 的範圍說明：

- 登入、裝置管理目前只有 API，操作畫面在 M2。
- 虛擬板（`runtime: virtual`）在 M1 只是資料狀態；真正會動的虛擬裝置在 M2。

## M2 虛擬裝置 + 儀表板

- [x] `packages/core`：虛擬裝置行為（`VirtualDevice`），照合約收設定與指令、回報狀態與事件；五種元件皆有行為
- [x] 伺服器：常駐執行所有虛擬板（`VirtualRunner`），與實體板走同一條 MQTT 路徑；重啟後接續狀態
- [x] 模擬外界輸入的 API（按下按鈕、溫溼度與類比讀值變化），僅虛擬板可用
- [x] 虛擬 ↔ 實體互轉：狀態與設定沿用，在線狀態正確交接
- [x] 網頁：首次設定與登入、登出
- [x] 網頁：裝置清單、「新增虛擬板」（選板子型號即上線）
- [x] 網頁：裝置頁——元件卡片即時顯示狀態、手動控制、虛擬板的模擬控制
- [x] 網頁：以表單接上／移除元件，下拉選單停用不能用的腳並以白話提醒要注意的腳
- [x] 即時更新（WebSocket，斷線自動重連）
- [x] 手機優先的版面、深色模式、可加到主畫面（manifest + service worker）
- [x] 端對端測試（Playwright，手機尺寸）：建立帳號→新增虛擬板→接元件→操作→即時更新，已納入 `verify.sh`
- [x] GitHub Actions 三個 job 通過（run 51732576308）

M2 的範圍說明：

- 接上元件目前用表單選腳位；圖示化的接線畫布是 M3。
- 元件以代號（如 `lamp`）顯示；給元件取中文顯示名稱留到 M3 一併設計。
- 「轉為實體板」的操作畫面在 M5；目前只有 API。

待人工驗收：

- 在真正的手機上「加到主畫面」：需要以 HTTPS 或 localhost 開啟網站（瀏覽器的規定），等 M5 設定好外網存取後確認。
  驗收方式：用手機瀏覽器開啟網站 → 選單中選「加到主畫面」→ 從主畫面圖示開啟，應以全螢幕顯示且能正常登入操作。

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
- 2026-12-25：M1。設定格式定為 `{ id, type, pins: { 角色: GPIO }, options }`（PLAN 原先的示意是扁平的 `pin` 欄位；此格式在 M1 才首次發布，無相容問題）。MQTT 連線規定 clientId 必須等於裝置代號。舊的 MVC 專案已刪除，仍可從 git 歷史取回。
- 2026-12-25：M2。新裝置一建立即為在線的虛擬板。切換虛擬／實體時清除報到資料（它描述的是上一個執行者）。API 型別（`DeviceView`、`LiveMessage` 等）移到 `packages/core` 供網頁共用。未變更 `contract/`。
