# firmware — 通用韌體

所有板子燒同一份韌體；板子接了什麼、哪支腳做什麼，由平台透過 MQTT 下發設定。

| 路徑 | 內容 |
|---|---|
| `platformio.ini` | 建置目標：`esp32`、`esp32s3`、`esp32c3` |
| `src/main.cpp` | 把核心接上真正的板子：WiFi、MQTT、快閃記憶體、腳位操作。只做接線，不放判斷邏輯 |
| `lib/iotcore/` | 與硬體無關的核心：設定、指令、元件驅動邏輯、開通資料解析。全部有主機端測試 |
| `lib/iotcore/src/contract_topics.h` | **產生檔**，來源是 `contract/mqtt-topics.json`，用 `pnpm contract:gen` 更新 |
| `lib/ArduinoJson/` | 隨專案附帶的第三方函式庫（MIT） |
| `test_host/` | 主機端測試，`scripts/verify.sh` 用 g++ 執行，不需要板子 |
| `wokwi.toml`、`diagram.json` | 在 Wokwi 上模擬用；`diagram.json` 由平台匯出，不手改 |

## 行為由誰決定

`contract/scenarios.json` 定義了一批情境（下指令、外界變化、時間經過 → 應回報什麼）。
`test_host/test_scenarios.cpp` 在韌體核心上執行它們，`packages/core/test/scenarios.test.ts` 在虛擬板上執行同一批。
**要改元件的行為，先改情境檔，再讓兩邊都通過**——這是「網站上模擬的結果 = 板子上的行為」的保證。

## 建置與燒錄

需要 [PlatformIO](https://platformio.org/install/cli)：

```bash
cd firmware
pio run                        # 建置三個目標
pio run -e esp32 -t upload     # 燒錄到接著 USB 的 ESP32
pio device monitor             # 看板子印出的訊息（115200）
```

## 開通（讓板子知道要連哪裡）

板子開機後會印出一行狀態，例如 `{"iot":{"firmware":"0.1.0","chip":"esp32","provisioned":false,...}}`。
在序列埠送入一行 JSON（結尾要換行）：

```json
{"provision":{"ssid":"WiFi 名稱","password":"WiFi 密碼","host":"伺服器的區網 IP","port":1883,"deviceId":"裝置代號","token":"權杖"}}
```

成功會回 `{"provisioned":true}` 並重新開機；失敗會回 `{"provisioned":false,"error":"原因"}`。
隨時送 `{"status":true}` 可以再看一次狀態。WiFi 密碼與權杖存在板子的快閃記憶體，不會被印出來。

## 主機端測試

```bash
bash scripts/verify.sh   # 第 7 步；或參考其中的 g++ 指令單獨執行
```

寫新邏輯時放在 `lib/iotcore/`（不 include `Arduino.h`，且要能以 C++11 編譯），並在 `test_host/` 加測試。
