# IOT Manager

自己架的網站（手機可用），管理多塊吃同一套韌體的 ESP32：接線先在網頁上畫好並模擬，再接實物、燒錄，之後遠端看資料、下指令、排程。

- 計畫與架構：[`docs/PLAN.md`](docs/PLAN.md)
- 進度：[`docs/ROADMAP.md`](docs/ROADMAP.md)

## 目錄

| 路徑 | 內容 |
|---|---|
| `contract/` | 裝置合約：MQTT 主題、元件 schema、板子目錄（單一事實來源） |
| `packages/core/` | 共用 TypeScript，瀏覽器與伺服器都用 |
| `packages/server/` | 伺服器（Fastify）：API、登入、內嵌 MQTT broker、SQLite；之後加入規則引擎 |
| `packages/web/` | 網頁（Vue 3）：登入、裝置清單、元件操作與模擬；之後加入接線畫布 |
| `e2e/` | 端對端測試（Playwright，手機尺寸） |
| `firmware/` | 通用韌體（PlatformIO，C++） |
| `scripts/verify.sh` | 一鍵跑完所有檢查 |

## 開發

需要 Node.js 22+ 與 pnpm 10+（`corepack enable` 即可取得 pnpm）。

```bash
pnpm install
pnpm dev          # 伺服器 :3000 + 網頁 :5173（有熱更新）
pnpm exec playwright install chromium   # 只需一次，端對端測試用
pnpm verify       # 合約檢查、lint、型別、測試、建置、韌體主機端測試、冒煙測試、端對端測試
```

## 在自己的電腦上執行

需要 Docker。

```bash
docker compose up -d --build
```

然後開 <http://localhost:3000>。第一次開啟會請你建立管理者帳號；接著按「新增虛擬板」，不需要任何硬體就能接上元件操作。資料庫存在 Docker 的 `iot-data` 磁碟區，重建容器不會遺失。

| 埠 | 用途 |
|---|---|
| 3000 | 網頁與 API |
| 1883 | MQTT，板子連入用 |
