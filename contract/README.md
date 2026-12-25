# contract — 裝置合約（單一事實來源）

實體板子、虛擬裝置、Wokwi 模擬都遵守這裡的定義。後端、前端、韌體、模擬器不得各自另訂。

| 路徑 | 內容 | 狀態 |
|---|---|---|
| `mqtt-topics.json` | MQTT 主題、方向、是否保留 | M0 |
| `components/` | 每種元件類型的 JSON Schema（設定、狀態、指令） | M1 起 |
| `boards/` | 板子目錄：每支腳的位置、能力、限制 | M1 起 |

## 規則

- 改了 `mqtt-topics.json` 後執行 `pnpm contract:gen`，會重新產生韌體用的
  `firmware/lib/iotcore/src/contract_topics.h`。`pnpm contract:check`（含在 `scripts/verify.sh`）
  會檢查產生檔是否與合約一致。
- `deviceId`、`componentId` 只能用 `[A-Za-z0-9_-]`，長度 1–32，避免與 MQTT 萬用字元衝突。
- 已發布的欄位不改語意；需要不相容變更時遞增 `contractVersion` 並在 `docs/ROADMAP.md` 記錄理由。
