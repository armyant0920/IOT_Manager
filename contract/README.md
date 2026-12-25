# contract — 裝置合約（單一事實來源）

實體板子、虛擬裝置、Wokwi 模擬都遵守這裡的定義。後端、前端、韌體、模擬器不得各自另訂。

| 路徑 | 內容 |
|---|---|
| `mqtt-topics.json` | MQTT 主題、方向、是否保留 |
| `messages.json` | 每個主題的訊息內容格式 |
| `components/<type>.json` | 元件類型：需要哪些腳、實際的接腳與電源接法（`terminals`）、安全提醒（`cautions`）、選項、狀態、指令、事件 |
| `boards/<id>.json` | 板子：每支腳的位置、板上標示、能力（`caps`）、注意事項（`flags`、`note`） |
| `pin-flags.json` | 腳位注意事項的嚴重程度與白話說明 |
| `scenarios.json` | 行為一致性情境：虛擬板與實體韌體都必須通過，確保模擬結果等於實機行為 |
| `schema/` | 上述檔案自身的結構定義 |

## 連線規則

- 板子以 MQTT 3.1.1 連到平台的 1883 埠。
- **帳號＝裝置代號，密碼＝平台核發的權杖，clientId 必須等於裝置代號。**
- 板子只能發布自己的上行主題（status、hello、state、event），只能訂閱自己的下行主題（config、cmd、ota）；
  元件那一層可用 `+`，例如 `iot/<deviceId>/cmd/+`。
- 連線時應以 Last Will 註冊 `status` = `offline`（保留），連上後發布 `online`（保留）。
- `config` 是保留訊息：訂閱後立刻會收到目前的設定；之後每次修改都會再收到，`version` 會遞增。

## 新增元件或板子

1. 在 `components/` 或 `boards/` 加一個 JSON 檔（檔名須等於 `type` 或 `id`）。
2. 執行 `pnpm contract:gen`，再執行 `pnpm contract:check`。
3. 板子的腳位資料要對照官方文件；`strapping` 的腳必須寫 `note` 說明開機時的要求。

## 規則

- 改了這裡的任何檔案後執行 `pnpm contract:gen`，會重新產生
  `firmware/lib/iotcore/src/contract_topics.h` 與 `packages/core/src/generated/contract.ts`。
  `pnpm contract:check`（含在 `scripts/verify.sh`）會驗證所有檔案並檢查產生檔是否一致。
- `deviceId`、`componentId` 只能用 `[A-Za-z0-9_-]`，長度 1–32，避免與 MQTT 萬用字元衝突。
- 已發布的欄位不改語意；需要不相容變更時遞增 `contractVersion` 並在 `docs/ROADMAP.md` 記錄理由。
