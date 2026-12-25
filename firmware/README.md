# firmware — 通用韌體

所有板子燒同一份韌體；板子接了什麼、哪支腳做什麼，由平台透過 MQTT 下發設定。

| 路徑 | 內容 |
|---|---|
| `platformio.ini` | 建置目標：`esp32`、`esp32s3`、`esp32c3` |
| `src/` | 進入點與硬體相關程式（WiFi、MQTT、元件驅動，M4 起） |
| `lib/iotcore/` | 與硬體無關的邏輯，可在電腦上測試 |
| `lib/iotcore/src/contract_topics.h` | **產生檔**，來源是 `contract/mqtt-topics.json`，用 `pnpm contract:gen` 更新 |
| `test_host/` | 主機端測試，`scripts/verify.sh` 用 g++ 執行 |

## 建置

需要 [PlatformIO](https://platformio.org/install/cli)：

```bash
cd firmware
pio run              # 建置三個目標
pio run -e esp32 -t upload   # 燒錄到接著 USB 的 ESP32
```

原則：邏輯盡量寫在 `lib/iotcore/`（不 include `Arduino.h`），這樣不接板子也能測。
