# IOT Manager

自己架的網站（手機可用），管理多塊吃同一套韌體的 ESP32：接線先在網頁上畫好並模擬，再接實物、燒錄，之後遠端看資料、下指令、排程。

- 計畫與架構：[`docs/PLAN.md`](docs/PLAN.md)
- 進度：[`docs/ROADMAP.md`](docs/ROADMAP.md)
- 讓 Claude 幫你操作：[`docs/AI.md`](docs/AI.md)
- 部署、接上實體板、從外面連回家：[`docs/DEPLOY.md`](docs/DEPLOY.md)

## 目錄

| 路徑 | 內容 |
|---|---|
| `contract/` | 裝置合約：MQTT 主題、元件 schema、板子目錄（單一事實來源） |
| `packages/core/` | 共用 TypeScript，瀏覽器與伺服器都用 |
| `packages/server/` | 伺服器（Fastify）：API、登入、內嵌 MQTT broker、SQLite、規則引擎、通知、歷史 |
| `packages/web/` | 網頁（Vue 3）：裝置操作與模擬、接線圖、搬到實體板、自動化規則、通知、歷史圖表 |
| `packages/mcp/` | Claude 桌面版的擴充套件（MCP）：讓 Claude 用說的操作平台 |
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

需要 Docker。完整步驟（含板子怎麼接上來、怎麼從外面連回家）見 [`docs/DEPLOY.md`](docs/DEPLOY.md)。

```bash
docker compose up -d --build
```

第一次建置會編譯韌體，需要幾分鐘。完成後開 <http://localhost:3000>：第一次開啟會請你建立管理者帳號；
接著按「新增虛擬板」，不需要任何硬體就能接上元件操作。測試滿意後，到裝置的「板子」分頁把它搬到實體板。
