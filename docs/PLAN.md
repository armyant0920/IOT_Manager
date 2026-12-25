# IOT Manager 重啟計畫

> 狀態：已定案（決策見第 9 節），可開始 M0　·　撰寫日：2026-12-25

## 1. 一句話目標

**一個自己架的網站（手機可用），管理多塊吃同一套韌體的 ESP32；接線先在網頁上用圖示拉好並模擬，確認沒問題才動手接實物、燒錄，之後遠端看資料、下指令、排程。**

設計上最重要的一條原則：**板子不寫各自的程式**。所有板子燒同一份「通用韌體」，這塊板子接了什麼、哪支腳做什麼，全部是平台下發的設定。這直接對應你原本「共用接口 API」的想法，也是讓「模擬」和「實機」能共用同一套平台的關鍵。

## 2. 現有專案評估

| 項目 | 現況 | 判斷 |
|---|---|---|
| 技術底 | ASP.NET MVC 5 / .NET Framework 4.8、EF6 edmx、SQL Server、SignalR 2、jQuery | 只能跑在 Windows/IIS，無法用 Linux 容器或樹莓派部署，不適合續用 |
| 內容 | 約 95% 是另一個練習專案（會員、商品、訂單、部落格…）和套件原始檔 | 與 IoT 無關 |
| IoT 部分 | `devicesController`（裝置表 CRUD、`ACK` 自動註冊、`SetConfig`）、`DeviceService`（每 30 秒輪詢）、`IOTController`（空殼） | 概念可留，程式碼不值得搬 |
| 韌體 | repo 內沒有任何板子端程式 | 需重做 |
| 模擬 / 手機 / 即時 | 無（SignalR 只有聊天範例） | 需重做 |

**當初卡住的真正原因是架構，不是你的能力：**

1. **方向反了**：伺服器用區網 IP 主動去連板子（`http://{wifiip}/SetConfig`、`/test1`）。伺服器一旦放到 Azure 就碰不到 `192.168.x.x`，IP 一換就失聯，而且每塊板子都要自己開 HTTP server。正解是**板子主動連出來**（MQTT），伺服器放哪都行。
2. **沒有「裝置能做什麼」的模型**：資料表只有 IP、備註、間隔，平台不知道板子上有繼電器還是感測器，所以做不出通用的控制畫面。
3. **沒有安全邊界**：`ACK`、`Create`、`Delete` 不需登入，任何人都能註冊或刪除裝置。

**值得保留的想法**：用 MAC 當裝置身分、開機自動報到、心跳判斷在線、每台可設定回報間隔。

**⚠️ 需要你馬上處理**：`Csharp_MVC_WebSite/Web.config` 把 Azure SQL 的帳號密碼和本機 `sa` 密碼明碼寫進了 git 歷史。請到 Azure 更換那組密碼（或直接刪掉那個資料庫）；刪檔案不會把它從歷史移除。

**結論：砍掉重練，舊程式移到 `legacy/` 留作參考，一個里程碑後刪除。**

## 3. 市面研究摘要

### 3.1 模擬器

| 工具 | 能做什麼 | 限制 | 對本專案的用途 |
|---|---|---|---|
| **Wokwi** | 瀏覽器模擬 ESP32/Arduino/Pico，跑**真正編譯出來的韌體**；有模擬 WiFi（可連 MQTT/HTTP）、VS Code 外掛、`wokwi-cli` 可放進 CI、可自訂晶片 | ESP32 模擬核心不開源、不能自架；連區網服務要 Private Gateway（付費方案功能，價格請以官網為準） | **韌體層模擬就用它**，我們只負責產生它的 `diagram.json` |
| **wokwi-elements / avr8js / rp2040js** | Wokwi 開源的部分（MIT）：零件圖示 Web Components、AVR 與 RP2040 CPU 模擬 | elements 只有外觀沒有行為；沒有 ESP32 | **拿 wokwi-elements 當我們接線畫布的零件圖示** |
| **Velxio** | 2026 年出現的開源、可自架多板模擬器（含 ESP32） | AGPLv3，借用其程式碼會傳染授權；專案很新 | 觀察、參考，不直接依賴 |
| **Tinkercad Circuits** | 最親民的拖拉接線＋積木程式 | 基本上只有 Arduino Uno，沒有 ESP32/WiFi，不能嵌入或串接 | 參考它的操作體驗 |
| SimulIDE / Proteus / QEMU / Renode | 桌面或專業級模擬 | 太重、不是網頁、學習成本高 | 不採用 |

**結論：不自己寫 ESP32 模擬器**（那是好幾人年的工作）。模擬分兩層，見第 5 節。

### 3.2 板子的編程方式

| 方式 | 特性 | 適合度 |
|---|---|---|
| **Arduino C++ + PlatformIO** | 教材與函式庫最多，可命令列建置、可 CI、Wokwi 直接支援 | ✅ 通用韌體用這個寫 |
| ESP-IDF | 官方原生框架，最完整也最難 | 過頭 |
| MicroPython | Python、可互動，但記憶體吃緊、函式庫較少 | 不採用 |
| **ESPHome** | 寫 YAML 就產生韌體，Home Assistant 生態主流 | 「設定取代程式」的最佳範例，我們借這個概念 |
| Tasmota | 一份預編韌體、刷完用網頁設定 | 同上，更接近我們的「通用韌體」模式 |
| 積木式（Blockly 類） | 視覺化程式 | 後期可用來做「自動化規則」編輯器，而不是寫韌體 |

**燒錄與更新**：ESP Web Tools 讓使用者在 Chrome/Edge 用 USB 一鍵燒錄並設定 WiFi（Improv），網頁需為 HTTPS 或 localhost；之後一律走 OTA 無線更新。也就是說**你這輩子每塊板子只需要插一次線**。

### 3.3 現成平台（要誠實說的）

Home Assistant + ESPHome 已經能做到「遠端控制一堆 ESP32」的八成功能，而且免費。如果目的只是「用」，直接裝它最快。本專案的價值在於：**自己的平台、接線圖＋模擬先行、對新手防呆**——這三點現成方案都沒做好。協定選 MQTT 也保留了日後接回 Home Assistant 的路。

### 3.4 用你手邊零件常見的應用

| 應用 | 零件 | 難度 |
|---|---|---|
| 遠端開關 / 定時插座 | 繼電器模組 | ★ |
| 溫溼度紀錄與曲線 | DHT22 / DS18B20 | ★ |
| 門窗開關、有人經過通知 | 磁簧開關、PIR | ★ |
| 門鈴 / 提醒音 | 蜂鳴器、揚聲器 | ★ |
| 自動澆水 | 土壤溼度 + 繼電器 + 小水泵 | ★★ |
| 餵食器、遙控窗簾 | 伺服馬達 / 步進馬達 + 驅動板 | ★★ |
| 萬用遙控器（冷氣、電視） | 紅外線發射 + 接收（先學碼再發射） | ★★ |
| 遠端看畫面 | ESP32-CAM | ★★★ |

以上就是通用韌體要支援的元件清單來源，依難度排進里程碑。

## 4. 架構

```
 手機 / 電腦瀏覽器 (PWA)
   │  HTTPS + WebSocket(即時)
   ▼
┌──────────────────────────────────────────┐
│ 伺服器（單一 Docker 容器）                  │
│  Node.js (Fastify) ── REST API / WebSocket │
│  內嵌 MQTT Broker (Aedes) ── 裝置驗證/ACL   │
│  規則與排程引擎                             │
│  SQLite ── 裝置、設定、歷史資料             │
└──────────────────────────────────────────┘
   ▲ MQTT（裝置主動連出，伺服器不需知道裝置 IP）
   │
   ├── 實體 ESP32（通用韌體）
   ├── 虛擬裝置（平台內建的行為模擬）
   └── Wokwi 裡跑的同一份韌體（韌體層模擬）
```

### 4.1 技術選擇

| 層 | 選擇 | 理由 |
|---|---|---|
| 語言 | **TypeScript 全端**（Node.js LTS，pnpm monorepo） | 見下方說明 |
| 後端 | Fastify + 內嵌 MQTT broker（Aedes） | 單一行程、單一容器；裝置權杖驗證直接查資料庫 |
| 資料庫 | SQLite + Drizzle ORM（含 migration） | 零維運；量大再換 PostgreSQL |
| 即時推播 | WebSocket | 瀏覽器即時收狀態 |
| 前端 | Vue 3 + Vite + TypeScript，PWA、手機優先 | 可加到主畫面、可離線開啟 |
| 接線畫布 | wokwi-elements（零件圖）+ 自製連線層 | MIT 授權 |
| 韌體 | C++（Arduino 框架）+ PlatformIO，每個晶片家族一個建置目標 | 可命令列建置與測試 |
| 部署 | docker compose；外網存取用 Tailscale 或 Cloudflare Tunnel | 不必在路由器開 port |

**為什麼不用 C#**：這個專案有三塊邏輯必須同時在瀏覽器和伺服器執行——元件定義與型別、接線防呆規則、虛擬裝置的行為。用 TypeScript 這三塊只寫一次、兩邊共用；用 C# 就得在前端用 TypeScript 再寫一遍並永遠保持同步，這正是這類專案最容易出錯的地方。代價是後端你讀起來沒 C# 順，但 TypeScript 的語法與 C# 很接近（同一位設計者），而且你工作上已在用 Vue。

### 4.2 板子目錄（支援多種板子）

平台不綁定單一型號。每種板子是 `contract/boards/` 裡的一個資料檔，描述：

- 晶片家族（決定燒哪個韌體檔）、外觀圖、每支腳的實體位置與板上絲印名稱
- 每支腳的能力：數位輸入/輸出、ADC、PWM、觸控、I2C/SPI 預設腳
- 每支腳的限制：只能輸入、開機腳位、被板上元件（快閃記憶體、攝像頭、內建 LED）占用、WiFi 開啟時不可用
- 板子層級的事實：邏輯電壓、有無 5V 腳、可供電流

接線防呆規則只讀這份資料，所以**新增一種板子＝新增一個資料檔**，不必改程式。裝置開機報到時會回報晶片型號，平台據此列出可能的板子讓你選；在畫布上則是直接從目錄挑板子。

初始目錄與建置目標：

| 板子 | 晶片家族 | 納入時機 |
|---|---|---|
| ESP32-DevKitC / NodeMCU-32S（WROOM-32，30 與 38 腳） | esp32 | M1 |
| ESP32-S3-DevKitC | esp32s3 | M1 |
| ESP32-C3 SuperMini / DevKitM | esp32c3 | M1 |
| ESP32-CAM（AI-Thinker） | esp32 | M7（攝像頭元件一起） |
| NodeMCU / Wemos D1 mini（ESP8266） | esp8266 | M7 |
| Arduino Uno / Nano（無 WiFi） | avr | 之後：作為 ESP32 的序列擴充板，或僅供畫布模擬 |

你不需要先告訴我型號；實機階段（M5）若手邊的板子不在目錄內，拍板子正反面或給賣場品名，補一個資料檔即可。

### 4.3 裝置合約（整個專案的核心）

實體板子、虛擬裝置、Wokwi 模擬三者**遵守同一份合約**，平台無從分辨也不需分辨。

```
iot/{deviceId}/status        裝置→平台  上線/離線（MQTT Last Will，保留訊息）
iot/{deviceId}/hello         裝置→平台  開機報到：韌體版本、晶片型號、MAC、支援的元件類型
iot/{deviceId}/config        平台→裝置  元件與腳位設定（保留訊息，裝置存入快閃記憶體）
iot/{deviceId}/state/{comp}  裝置→平台  元件目前狀態 / 感測值
iot/{deviceId}/cmd/{comp}    平台→裝置  指令（開、關、轉到 90 度、發送紅外線碼…）
iot/{deviceId}/event/{comp}  裝置→平台  事件（按鈕被按、偵測到人）
iot/{deviceId}/ota           平台→裝置  韌體更新網址與雜湊
```

設定範例（平台下發給某塊板子）：

```json
{
  "version": 3,
  "components": [
    { "id": "lamp", "type": "relay",  "pins": { "signal": 26 }, "options": { "activeLow": true } },
    { "id": "room", "type": "dht22",  "pins": { "data": 4 },    "options": { "intervalSec": 60 } },
    { "id": "door", "type": "switch", "pins": { "signal": 27 }, "options": { "pullup": true, "inverted": true, "debounceMs": 50 } }
  ]
}
```

每種元件類型在 `contract/components/` 有一份定義，描述它需要哪些腳、有哪些選項、狀態長什麼樣、可接受哪些指令；連線與權限規則見 `contract/README.md`。後端、前端、韌體、模擬器都以這份 schema 為準並在 CI 做合約測試。

## 5. 模擬策略（兩層）

**第一層：行為模擬（自己做，是平台內建功能）**
在網頁上拉好接線圖 → 按「模擬」→ 平台啟動一個**虛擬裝置**，它照合約連上 MQTT，網頁上的虛擬繼電器會亮、虛擬溫度計可以拖數值、虛擬按鈕可以按。儀表板、排程、規則、手機操作全部可以在**沒有任何實體板子**時跑通。因為通用韌體是「設定驅動」的，行為模擬的結果對實機有很高的參考性。這層同時也是整個專案的自動化測試基礎。

**第二層：韌體模擬（接 Wokwi，不自己做）**
平台把同一份接線圖匯出成 Wokwi 的 `diagram.json`，用 Wokwi 跑**真正編譯出來的通用韌體**，驗證韌體本身沒問題。這層主要給開發與 CI 用（`wokwi-cli`），一般使用不必碰。

**從虛擬板到實體板（核心使用流程）**

平台上的「裝置」是一筆獨立的紀錄，擁有自己的名稱、板子型號、接線圖、元件設定、儀表板版面、排程與規則。它背後由誰執行是可切換的：

1. **新增虛擬板**：在管理介面按「新增裝置」→ 選板子型號 → 立刻得到一塊已連線的虛擬板，不需要任何硬體。
2. **在網站上接線與操作**：拉零件、連線、按「模擬」，虛擬板照設定運作；可以操作開關、拖動感測值、設排程與規則，反覆調整到滿意。
3. **轉為實體**：按「轉為實體板」→ 平台顯示逐步接線清單 → 用 USB 在網頁上燒錄通用韌體並設定 WiFi → 實體板以**同一個裝置身分**連上來，平台自動下發同一份設定。儀表板、排程、規則、歷史資料全部沿用，不需重設。
4. **隨時可切回**：實體板離線或想試新接法時，可以把同一個裝置切回虛擬執行，或複製一份成新的虛擬板來實驗，不影響正在運作的實體板。

實作上的要求：設定屬於「裝置紀錄」而不是屬於硬體；虛擬板與實體板走同一份合約、同一條 MQTT 路徑，平台其餘部分不區分兩者。

**接線防呆（針對「電路知識不足」）**
接線畫布內建規則檢查，接錯當場標紅並用白話說明原因：

- 腳位能力：GPIO 34–39 只能輸入；開機腳位（0、2、12、15）接錯會開不了機；WiFi 開啟時 ADC2 不能用
- 電壓：ESP32 是 3.3V，5V 訊號直接進 GPIO 會燒
- 負載：馬達、水泵不能直接接 GPIO，要經過繼電器模組或驅動板；伺服馬達要獨立供電
- 衝突：同一支腳被兩個元件使用

通過檢查後產生**逐步接線清單**（「把繼電器模組的 IN 接到板子標示 26 的腳…」），照著接即可。

## 6. Repo 結構

```
contract/    元件類型 schema、板子目錄、MQTT 主題定義（單一事實來源）
packages/
  core/      共用 TypeScript：型別、接線防呆規則、虛擬裝置行為（瀏覽器與伺服器共用）
  server/    Fastify：API、MQTT broker、規則引擎
  web/       Vue PWA：儀表板、接線畫布、模擬面板、燒錄頁
firmware/    PlatformIO 通用韌體 + Wokwi 測試設定
docs/        本計畫、ROADMAP.md、架構決策
scripts/     verify.sh（一鍵跑完所有檢查）
legacy/      舊的 MVC 專案（M1 完成後刪除）
```

## 7. 里程碑

每個里程碑都以「可自動驗證的條件」收尾，這也是給 `/goal` 用的完成條件。順序刻意安排成**前四個里程碑完全不需要實體硬體**。

| # | 名稱 | 內容 | 完成條件 |
|---|---|---|---|
| **M0** | 地基 | 舊碼移到 `legacy/`；建立上述結構；`CLAUDE.md`；`docs/ROADMAP.md`；`scripts/verify.sh`；GitHub Actions；docker compose 空殼 | `verify.sh` 通過；CI 綠燈 |
| **M1** | 合約 + 平台核心 | `contract/` 元件 schema（relay、switch、dht22、analog、buzzer）與板子目錄（esp32、esp32s3、esp32c3）；`packages/core` 型別；後端：登入、裝置註冊與權杖、內嵌 MQTT、狀態/指令 API、WebSocket | 整合測試：一個測試用 MQTT 客戶端扮演裝置，完成報到→收設定→回報狀態→收指令 |
| **M2** | 虛擬裝置 + 儀表板 | 管理介面「新增虛擬板」（選板子型號即上線）；伺服器端虛擬裝置；手機優先的儀表板（裝置列表、元件卡片、即時狀態、手動控制）；PWA | Playwright 端對端測試：建立虛擬裝置→在手機尺寸畫面切換繼電器→狀態即時更新 |
| **M3** | 接線畫布 + 防呆 | 圖示化接線（點選元件接腳與板子腳位）、腳位規則檢查、產生設定與逐步接線清單、儲存即由虛擬板模擬 | 規則檢查單元測試涵蓋第 5 節所有規則，且對目錄內每種板子都跑過；E2E：畫圖→模擬→操作 |
| **M4** | 通用韌體 v1 | PlatformIO 專案；WiFi 佈建；MQTT 合約實作；設定存 NVS；M1 的五種元件；匯出 Wokwi `diagram.json` | 韌體邏輯的原生單元測試通過；`pio run` 對 esp32、esp32s3、esp32c3 三個目標都建置成功；（有 Wokwi token 時）`wokwi-cli` 冒煙測試 |
| **M5** | 上實機 | 「轉為實體板」流程（同一裝置身分、設定與規則沿用，可切回虛擬）；網頁燒錄頁（ESP Web Tools）；OTA；部署文件；外網存取 | 建置產物與 manifest 正確；**需要你在實體板子上驗收**（清單見 ROADMAP） |
| **M6** | 排程與規則 | 定時、條件觸發（「溼度低於 30% 就開水泵 10 秒」）、通知（Web Push）；歷史資料與圖表 | 規則引擎單元測試；E2E 用虛擬裝置驗證觸發 |
| **M7** | 元件擴充 | 伺服馬達、直流馬達驅動、紅外線學碼/發射、NeoPixel、ESP32-CAM 快照；板子目錄加入 ESP32-CAM 與 ESP8266 | 每種元件：schema + 虛擬實作 + 韌體驅動 + 防呆規則 + 測試 |
| **M6b** | AI 連接 | MCP 連接介面：讓 Claude（桌面版／Claude Code，用現有訂閱、不需 API 金鑰）直接對平台新增裝置、接元件、設規則、查狀態；「複製給 AI 的說明」按鈕作為不需設定的備案 | MCP 工具的整合測試；所有操作都經過既有的防呆與規則驗證 |
| 之後 | 視需要 | Home Assistant MQTT Discovery、Arduino Uno 作為 ESP32 的擴充板、把簡單規則下放到板子（斷網時照常執行） | — |

## 7.1 自動化與 AI 的定位（2026-12-25 定案）

- **使用者不寫韌體程式。** 「當…就…」的邏輯是**規則**——一份結構化的資料，由伺服器執行；不需編譯、不需燒錄，可先在虛擬板上試。
- 規則格式定義在 `packages/core`，是唯一的事實來源。編輯方式可以有多種，產出的都是同一份規則：
  1. 網頁表單（M6，手機優先）。
  2. AI：透過 MCP 讓 Claude 直接操作平台（M6b）。走使用者現有的 Claude 訂閱，不需要 API 金鑰，也不必複製貼上。
- **不做**：積木式編輯器（評估後決定不做）；由 AI 或任何工具產生每塊板子各自的韌體（會破壞「同一份韌體 + 模擬等於實機」的設計）。
- 已知限制：規則由伺服器執行，伺服器關機或斷網時不會動作。

## 8. 用 `/goal` 持續迭代

`/goal <條件>` 會讓 Claude Code 一輪接一輪做下去，每輪結束由另一個模型依**對話內容**判斷條件是否達成。要點：

- 一個 session 同時只有一個 goal；**一個里程碑一個 goal**，不要設「把整個專案做完」。
- 條件要寫成**可被證明的終點**，而且要求把證據印出來（判斷者只看得到對話）。
- 要無人值守，session 需在 auto 模式。
- 進度寫在 `docs/ROADMAP.md`（勾選清單），這樣換 session、中斷後都能接續。

**建議指令（M0，其餘里程碑把編號換掉即可）：**

```
/goal docs/ROADMAP.md 中 M0 的所有項目都已勾選；最後一輪有實際執行 scripts/verify.sh 並顯示其輸出且結束碼為 0；所有變更已 commit 並 push 到目前的開發分支。不得為了通過而略過、停用或刪除測試；遇到需要實體硬體或外部帳號才能完成的項目，在 ROADMAP 標記「待人工驗收」並說明原因，不算未完成。
```

**通用版（之後每個里程碑）：**

```
/goal 依 docs/PLAN.md 完成里程碑 M<N>：docs/ROADMAP.md 中 M<N> 的項目全部勾選或標記「待人工驗收」；最後一輪執行 scripts/verify.sh 顯示輸出且結束碼為 0；變更已 commit 並 push。不得略過或停用測試；不得修改 contract/ 中已發布的欄位語意，如需變更先在 ROADMAP 記錄理由。
```

`verify.sh` 是關鍵：它把後端測試、前端型別檢查與測試、E2E、合約測試、韌體建置串成一個指令，goal 才有客觀的終點。這就是為什麼 M0 先做它。

## 9. 已定案的決策（2026-12-25）

| # | 問題 | 決定 |
|---|---|---|
| 1 | 語言 | TypeScript 全端（理由見 4.1）；韌體 C++ |
| 2 | 伺服器 | 放在自己的電腦，Docker 執行；外網存取用 Tailscale |
| 3 | 舊程式 | M0 移到 `legacy/`，M1 完成後刪除 |
| 4 | Home Assistant | 目前沒有使用；相容功能排在最後 |
| 5 | 板子 | 不綁定型號，以板子目錄支援多種板子（見 4.2） |

## 10. 風險

- **範圍膨脹**：接線畫布很容易越做越像 CAD。M3 只做「板子 + 模組」等級的連線，不做電阻電容等級的電路模擬。
- **模擬 ≠ 實機**：行為模擬驗不出接觸不良、供電不足、雜訊。M5 的實機驗收不能省。
- **Wokwi 依賴**：它是外部商業服務，方案與價格會變。因此它只放在第二層，平台核心功能不依賴它。
- **安全**：能遠端開繼電器的東西不可裸奔。M1 就要有登入、每台裝置獨立權杖、MQTT ACL；外網存取走 VPN/Tunnel，不直接開 port。
- **市電**：繼電器控制 110V 有觸電與火災風險。初期所有範例只用低壓（5V/12V）負載；要控市電請用有認證的成品智慧插座模組。

## 參考來源

- Wokwi：<https://docs.wokwi.com/wokwi-ci/getting-started>、<https://wokwi.com/pricing>、<https://github.com/wokwi/wokwi-cli>、<https://docs.espressif.com/projects/esp-idf/en/stable/third-party-tools/wokwi.html>
- 開源模擬元件：<https://github.com/wokwi/wokwi-elements>、<https://github.com/wokwi/avr8js>、<https://github.com/wokwi/rp2040js>
- Velxio：<https://www.cnx-software.com/2026/04/04/velxio-open-source-self-hosted-arduino-raspberry-pi-and-esp32-simulator/>
- ESP Web Tools / Improv：<https://esphome.github.io/esp-web-tools>、<https://home-assistant.io/blog/2021/06/16/power-up-your-esp-projects>
- 韌體比較：<https://deepbluembedded.com/what-is-esphome-how-it-works/>、<https://neilturner.me.uk/?p=19908>
- `/goal`：<https://code.claude.com/docs/en/goal>
