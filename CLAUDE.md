# IOT Manager — 給 Claude 的工作說明

先讀 `docs/PLAN.md`（架構與決策）和 `docs/ROADMAP.md`（目前做到哪）。

## 指令

- `pnpm install` — 安裝
- `bash scripts/verify.sh` — **完成任何工作前都要跑，結束碼必須是 0**
- `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` — 個別步驟
- `pnpm --filter @iot/server test`（或 `@iot/core`、`@iot/web`）— 單一套件
- `pnpm build && pnpm e2e` — 端對端測試（Playwright，手機尺寸；會啟動建置後的伺服器並用全新資料庫）。截圖輸出到 `test-results/screenshots/`
- `pnpm --filter @iot/mcp build` — 產生擴充套件（`packages/mcp/dist/iot-manager.mcpb`）；`pnpm build` 會一併執行
- `pnpm contract:gen` — 改了 `contract/` 後重新產生衍生檔（韌體標頭、`packages/core/src/generated/contract.ts`）
- `pnpm --filter @iot/server db:generate` — 改了 `packages/server/src/db/schema.ts` 後產生 migration（已發布的 migration 不修改，只新增）

## 規則

- **`contract/` 是單一事實來源。** 主題、元件、板子的定義只放這裡；程式從這裡讀或由這裡產生，不另外寫死。
- **瀏覽器和伺服器都要用的邏輯放 `packages/core`**（型別、接線防呆規則、虛擬裝置行為），不可在 web 和 server 各寫一份。
- **韌體邏輯盡量放 `firmware/lib/iotcore`**，不 include `Arduino.h`，並在 `firmware/test_host` 加測試。
- **元件行為由 `contract/scenarios.json` 定義**：改行為時先改情境，再讓虛擬板（`packages/core/src/virtual.ts`）與韌體（`firmware/lib/iotcore`）都通過。只改一邊會讓模擬與實機不一致。
- `firmware/lib/iotcore` 必須能以 C++11 編譯（板子的工具鏈），`verify.sh` 會檢查。
- `firmware/diagram.json` 由 `toWokwiDiagram` 產生（測試會比對）；改了接線規則或 `wokwi` 對應表後要重新產生。
- `firmware/lib/iotcore/src/contract_topics.h` 與 `packages/core/src/generated/` 是產生檔，不手改。
- **規則格式只定義在 `packages/core/src/rules.ts`**（`validateRule`、`describeRule`）。表單、規則引擎、之後的 MCP 都透過它；不要在別處另寫驗證。
- 規則引擎的狀態觸發是邊緣觸發；改動觸發邏輯時要顧到「建立時已符合不執行」「重啟後不重複執行」（見 `packages/server/test/rules.test.ts`）。
- 圖表：單一數列、單一座標軸、2px 線、點選顯示數值、附表格檢視（`packages/web/src/components/HistoryChart.vue`）。不要做雙座標軸。
- **`packages/mcp`（Claude 桌面版擴充套件）不做驗證或權限判斷**，一律呼叫伺服器 API。新增 API 時想清楚 AI 助理該不該能用：不該的話加進 `packages/server/src/app.ts` 的 `TOKEN_FORBIDDEN`，並在 `test/tokens.test.ts` 補上。
- 給 AI 的說明由 `packages/core/src/guide.ts` 產生；改規則格式時，說明裡的範例必須仍能通過 `validateRule`（有測試）。
- MCP 橋接程式不可寫 stdout（那是協定用的），訊息寫 stderr。
- WiFi 密碼只在瀏覽器與板子之間傳遞（`packages/web/src/serial.ts`），不可送到伺服器或寫入任何儲存。
- 無線更新的下載網址必須用板子開通時的伺服器位址（`devices.server_host`），韌體會拒絕其他主機。
- `e2e/` 的測試檔以序號命名決定順序；`1-dashboard` 假設資料庫是全新的，必須最先執行。
- 回給使用者的 API 錯誤用 `ApiError`（`packages/server/src/errors.ts`），訊息寫白話中文。
- 密碼、權杖只存雜湊；權杖只在核發當下回傳一次，不寫進 log。
- 每個功能都要有測試；不得為了通過而略過、停用或刪除測試。
- 需要實體板子或外部帳號才能驗證的項目，在 ROADMAP 標「待人工驗收」並寫明如何驗收。
- 元件定義的 `terminals` 描述實際要接的每一條線（訊號、電源、接地）；電源接腳必須寫 `accepts`（可接的電壓）與 `note`（白話原因）。
- 接線相關的判斷（規劃、檢查、說明、步驟）都在 `packages/core/src/wiring.ts`；`packages/web/src/diagram.ts` 只負責算座標。
- 新增元件類型時，除了 `contract/components/`，還要在 `packages/core/src/virtual.ts` 加上虛擬行為、在 `packages/web/src/components/ComponentCard.vue` 加上顯示方式（測試會檢查前者）。
- `@playwright/test` 釘在 1.63.0，與這個雲端環境預裝的 Chromium 相符；升級會導致本機找不到瀏覽器。
- TypeScript 釘在 6.x：`typescript-eslint` 與 `vue-tsc` 尚不支援 7。升級前先確認兩者都支援。
- 使用者介面文字、文件、程式註解用繁體中文；識別字用英文。
- 使用者不熟電路：錯誤訊息與接線說明要用白話，講「接到板子上標示 26 的腳」，不要只丟術語。
- 舊的 ASP.NET MVC 專案已刪除（M1）。git 歷史中的 `Web.config` 含有已外洩的舊密碼，不要取回或複製。

## 這個雲端環境的限制

- PlatformIO 的下載站被網路政策擋住，無法在此執行 `pio run`。ESP32 建置由 GitHub Actions 的 `firmware` job 驗證；推上去後用
  `gh api "repos/armyant0920/IOT_Manager/actions/runs?branch=<分支>&per_page=5"`（回傳的陣列鍵是 `workflow_runs`），再用 `.../actions/runs/<id>/jobs` 查看結果。
- 沒有 Docker daemon，映像建置同樣由 CI 的 `docker` job 驗證。
