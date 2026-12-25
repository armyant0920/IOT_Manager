#!/usr/bin/env bash
# 一鍵執行所有本機可做的檢查。任何一步失敗就以非 0 結束。
# 韌體的 ESP32 建置與 Docker 映像建置需要額外工具，由 GitHub Actions 執行（見 .github/workflows/ci.yml）。
# 端對端測試需要 Playwright 的 Chromium：pnpm exec playwright install chromium
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n\033[1m==> %s\033[0m\n' "$1"; }

step "1/9 安裝相依套件（鎖定版本）"
pnpm install --frozen-lockfile

step "2/9 合約檢查"
pnpm contract:check

step "3/9 Lint"
pnpm lint

step "4/9 型別檢查"
pnpm typecheck

step "5/9 單元測試"
pnpm test

step "6/9 建置"
pnpm build

step "7/9 韌體主機端測試 (g++)"
mkdir -p firmware/build_host
# 板子用的工具鏈以 C++11 編譯函式庫，這裡先確認 iotcore 沒有用到更新的語法。
for src in firmware/lib/iotcore/src/*.cpp; do
  g++ -std=gnu++11 -Wall -Wextra -Werror -fsyntax-only -Ifirmware/lib/iotcore/src -isystem firmware/lib/ArduinoJson/src "$src"
done
for test in firmware/test_host/test_*.cpp; do
  name="$(basename "$test" .cpp)"
  g++ -std=c++17 -Wall -Wextra -Werror -Ifirmware/lib/iotcore/src -isystem firmware/lib/ArduinoJson/src \
    firmware/lib/iotcore/src/*.cpp "$test" -o "firmware/build_host/$name"
  # 情境測試需要情境檔的路徑；其他測試會忽略這個參數。
  "firmware/build_host/$name" contract/scenarios.json
done

step "8/9 冒煙測試：啟動建置後的伺服器"
PORT="${VERIFY_PORT:-3917}"
SMOKE_DIR="$(mktemp -d)"
PORT="$PORT" MQTT_PORT="$((PORT + 1))" HOST=127.0.0.1 DATA_DIR="$SMOKE_DIR" WEB_DIST=packages/web/dist \
  node packages/server/dist/main.js >"$SMOKE_DIR/server.log" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true; rm -rf "$SMOKE_DIR"' EXIT
ok=0
for _ in $(seq 1 50); do
  if curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 0.1
done
[ "$ok" = 1 ] || { echo "✗ /api/health 沒有回應"; cat "$SMOKE_DIR/server.log"; exit 1; }
# 資料庫已建立且 migration 已套用：全新資料庫應要求首次設定。
curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/api/auth/status" | grep -q '"setupRequired":true' || { echo "✗ /api/auth/status 不正確"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' --noproxy '*' "http://127.0.0.1:$PORT/api/devices")" = 401 ] || { echo "✗ 未登入應回 401"; exit 1; }
curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/" | grep -q '<div id="app">' || { echo "✗ 首頁沒有回傳前端"; exit 1; }
echo "伺服器啟動、資料庫初始化、登入保護與首頁皆正常"

# Claude 桌面版的擴充套件：用打包好的檔案，以它實際被執行的方式（stdio）對這台伺服器操作一輪。
node packages/mcp/scripts/smoke.mjs "http://127.0.0.1:$PORT"
kill "$SERVER_PID" 2>/dev/null || true

step "9/9 端對端測試（手機尺寸的瀏覽器實際操作）"
pnpm e2e

printf '\n\033[1;32m✓ 全部檢查通過\033[0m\n'
