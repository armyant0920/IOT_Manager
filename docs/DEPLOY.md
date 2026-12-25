# 部署與上實機

這份文件說明怎麼在自己的電腦上把 IOT Manager 跑起來、把板子接上來，以及怎麼從外面連回家。

## 1. 在自己的電腦上啟動

需要 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（Windows、macOS）或 Docker Engine（Linux）。

```bash
git clone https://github.com/armyant0920/IOT_Manager.git
cd IOT_Manager
docker compose up -d --build
```

第一次建置會下載 ESP32 的編譯工具並編譯韌體，需要幾分鐘到十幾分鐘；之後會快很多。
完成後在這台電腦上開 <http://localhost:3000>，第一次會請你建立管理者帳號。

| 埠 | 用途 | 誰會連 |
|---|---|---|
| 3000 | 網頁、API、韌體檔下載 | 你的瀏覽器、手機；板子做無線更新時 |
| 1883 | MQTT | 板子 |

資料（帳號、裝置、設定）存在 Docker 的 `iot-data` 磁碟區，重建容器不會遺失。

## 2. 讓板子找得到這台電腦

板子要透過家裡的網路連回這台電腦，所以要知道它的**區網 IP**（通常是 `192.168.x.x`）：

- Windows：開「命令提示字元」執行 `ipconfig`，看「IPv4 位址」。
- macOS：系統設定 → 網路 → 目前連線的詳細資訊。
- Linux：`ip -4 addr`。

建議做兩件事：

1. **固定這個 IP**：到路由器的管理頁面，把這台電腦設成「固定配發」（DHCP 保留）。否則哪天 IP 變了，所有板子都會連不回來，得重新寫入連線設定。
2. **告訴伺服器**：在專案目錄建立 `.env` 檔，寫入 `PUBLIC_HOST=192.168.1.10`（換成你的 IP），再執行 `docker compose up -d`。之後網頁會自動帶入這個位址。

**防火牆**：這台電腦必須允許區網內的裝置連入 3000 與 1883 埠。Windows 第一次啟動 Docker 時若跳出防火牆詢問，請選「私人網路」允許。板子一直連不上來時，這是最常見的原因。

## 3. 把虛擬板搬到實體板

在網站上打開裝置 →「板子」分頁 →「搬到實體板」，照畫面的四個步驟做：

1. **接線**：照「接線」分頁最下面的逐步清單接。接線時先拔掉 USB。
2. **燒錄韌體**：用 USB 線把板子接到電腦，按「燒錄韌體」。
3. **連線設定**：填 WiFi 名稱、密碼、伺服器位址（上一節的區網 IP），按「寫入板子」。
4. **上線**：板子重新開機後 10–20 秒內會連上來。

限制與注意事項：

- 燒錄與寫入設定要用**電腦上的 Chrome 或 Edge**。手機、Firefox、Safari 不支援從網頁連接 USB 裝置。
- 網頁必須用 `http://localhost:3000`（在跑伺服器的那台電腦上）或 https 開啟，瀏覽器才允許連接 USB。
  也就是說：**燒錄請在跑伺服器的那台電腦上做**，或先完成第 5 節的 https 設定。
- 板子只支援 **2.4GHz** 的 WiFi。
- 清單裡看不到板子：換一條能傳資料的 USB 線（很多線只能充電），或安裝 USB 轉序列埠的驅動程式（CP210x 或 CH340，看板子上的晶片）。
- 燒錄時連不上：按住板子上的 BOOT 鍵再按「燒錄」，開始寫入後放開。
- WiFi 密碼只從瀏覽器直接寫進板子，不會傳到伺服器。

之後想換 WiFi、換一塊板子，或板子連不回來：「板子」分頁 →「重新燒錄或寫入連線設定」。
想回到模擬：「切回虛擬板」（實體板會被中斷，設定與狀態保留）。

## 4. 更新

**更新網站與韌體檔**：

```bash
git pull
docker compose up -d --build
```

**更新板子上的韌體**：網站更新後，「板子」分頁會顯示「有新的韌體」，按「無線更新韌體」即可，不必再插 USB。
板子會從伺服器下載、核對檔案完整後才換上新韌體；下載失敗或檔案不對時維持原本的版本。

## 5. 從外面連回家（手機用行動網路時）

**不要**在路由器上把 3000 或 1883 埠直接開到網際網路：板子與伺服器之間的連線沒有加密，登入頁也不該直接暴露在外。

建議用 [Tailscale](https://tailscale.com/)（個人使用免費）：

1. 在跑伺服器的電腦和你的手機上都安裝 Tailscale，登入同一個帳號。
2. 在電腦上執行 `tailscale serve --bg 3000`，它會給你一個 `https://<電腦名稱>.<你的網域>.ts.net` 的網址。
3. 手機開著 Tailscale 時，用那個網址就能從任何地方連回家，而且是 https。

有了 https 之後：

- 手機瀏覽器可以把網站「加到主畫面」，像 App 一樣全螢幕開啟。
- 手機可以接收系統通知：「通知」分頁 →「在這個裝置開啟」。iPhone 要先加到主畫面，並從主畫面開啟。
  伺服器所在的電腦需要能連上網際網路（通知是經由 Google／Apple 的推播服務送到手機）。
- 其他電腦也可以用這個網址做網頁燒錄。

板子不需要裝任何東西：它們留在家裡的網路，繼續用區網 IP 連伺服器。

## 讓 Claude 幫你操作

見 [`AI.md`](AI.md)：在網站的「設定」分頁下載擴充套件、產生連線權杖，就能在 Claude 桌面版用說的新增裝置與規則。

## 6. 備份與還原

```bash
# 備份（產生 iot-backup.tar）
docker run --rm -v iot_manager_iot-data:/data -v "$PWD":/backup busybox tar cf /backup/iot-backup.tar -C /data .
# 還原（會覆蓋現有資料；先 docker compose down）
docker run --rm -v iot_manager_iot-data:/data -v "$PWD":/backup busybox sh -c "rm -rf /data/* && tar xf /backup/iot-backup.tar -C /data"
```

磁碟區的實際名稱可用 `docker volume ls` 確認（通常是「資料夾名稱小寫」加上 `_iot-data`）。

還原到另一台電腦時，板子記的是舊電腦的 IP：把新電腦設成同一個 IP，或對每塊板子重新寫入連線設定。

## 7. 韌體檔（不用 Docker 時）

Docker 映像已內含韌體檔。若是用 `pnpm dev` 之類的方式直接執行伺服器，要自己準備：

```bash
cd firmware && pio run && cd ..
node scripts/package-firmware.mjs firmware/.pio/build firmware-dist
FIRMWARE_DIR=firmware-dist PUBLIC_HOST=192.168.1.10 pnpm --filter @iot/server start
```

也可以從 GitHub Actions 的執行結果下載 `firmware-dist` 產物，解壓縮後把 `FIRMWARE_DIR` 指過去。
沒有設定 `FIRMWARE_DIR` 時，網站其他功能不受影響，只是「燒錄韌體」與「無線更新」不可用。

## 環境變數

| 變數 | 預設 | 說明 |
|---|---|---|
| `PORT` | 3000 | 網頁與 API 的埠 |
| `MQTT_PORT` | 1883 | 板子連入的埠 |
| `PUBLIC_HOST` | （無） | 這台伺服器在區網上的位址，給板子用 |
| `TZ` | 系統時區（Docker 內預設 `Asia/Taipei`） | 定時規則依據的時區，例如 `Asia/Taipei` |
| `DATA_DIR` | `./data`（Docker 內為 `/data`） | 資料庫所在目錄 |
| `FIRMWARE_DIR` | （無；Docker 內為 `/app/firmware`） | 韌體檔目錄 |
| `EXTENSION_FILE` | （無；Docker 內為 `/app/extension/iot-manager.mcpb`） | Claude 桌面版擴充套件的檔案，供「設定」分頁下載 |
| `WEB_DIST` | （無；Docker 內為 `/app/web`） | 前端檔案目錄 |
