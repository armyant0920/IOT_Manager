<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DeviceView } from '@iot/core';
import { messageOf } from '../api';
import { buildProvisionLine, provisionOverSerial, serialSupported, type ProvisionData, type SerialPortLike } from '../serial';
import { boardOf, loadBoardInfo, sendOta, setRuntime, state } from '../store';

const props = defineProps<{ device: DeviceView }>();
const emit = defineEmits<{ wiring: [] }>();

type Step = 'idle' | 'wire' | 'flash' | 'connect' | 'waiting';
const step = ref<Step>('idle');
const error = ref('');
const progress = ref('');
const busy = ref(false);
const ssid = ref('');
const wifiPassword = ref('');
const host = ref('');
const manualLine = ref('');
const slow = ref(false);
const otaMessage = ref('');
let slowTimer: ReturnType<typeof setTimeout> | undefined;

const board = computed(() => boardOf(props.device));
const canSerial = serialSupported();
const firmware = computed(() => state.firmware);
const chipSupported = computed(() => board.value !== undefined && (firmware.value?.chips.includes(board.value.firmwareTarget) ?? false));
const onlineAsReal = computed(() => props.device.runtime === 'real' && props.device.online);
const updateAvailable = computed(
  () => onlineAsReal.value && firmware.value?.available === true && props.device.hello !== null && props.device.hello.firmware !== firmware.value.version,
);

/** 猜一個板子連得到的伺服器位址。localhost 只有這台電腦自己認得，板子用不了。 */
function suggestHost(): string {
  const info = state.serverInfo;
  if (info?.publicHost) return info.publicHost;
  if (props.device.serverHost) return props.device.serverHost;
  const here = location.hostname;
  if (here !== 'localhost' && here !== '127.0.0.1' && here !== '[::1]') return here;
  return '';
}

onMounted(async () => {
  try {
    await loadBoardInfo();
  } catch (err) {
    error.value = messageOf(err);
  }
  host.value = suggestHost();
});

// 換到別台裝置時，丟掉進行到一半的流程與已輸入的 WiFi 密碼。
watch(() => props.device.id, () => {
  step.value = 'idle';
  wifiPassword.value = '';
  manualLine.value = '';
  error.value = '';
  host.value = suggestHost();
});

// 使用者一修改欄位，上一次的錯誤訊息就不再適用。
watch([ssid, wifiPassword, host], () => (error.value = ''));

// 等板子上線：一上線就算完成；太久沒上線就顯示排除方法。
watch([step, () => props.device.online], ([s]) => {
  clearTimeout(slowTimer);
  if (s !== 'waiting') return;
  slow.value = false;
  if (!props.device.online) slowTimer = setTimeout(() => (slow.value = true), 20_000);
});

function start(at: Step) {
  error.value = '';
  manualLine.value = '';
  step.value = at;
  if (at === 'flash') void import('esp-web-tools/dist/install-button.js').catch(() => {});
}

function hostProblem(): string | undefined {
  const value = host.value.trim();
  if (value === '') return '請填入伺服器位址。';
  if (/^(localhost|127\.|\[?::1)/.test(value)) return '「localhost」只有這台電腦自己認得，板子連不到。請填這台電腦在家裡網路上的 IP（例如 192.168.1.10）。';
  if (!/^[A-Za-z0-9.-]+$/.test(value)) return '伺服器位址只要填 IP 或主機名稱，不要包含 http:// 或斜線。';
  return undefined;
}

/** 核發權杖並組出要寫進板子的設定。權杖只存在這個函式的回傳值裡。 */
async function issue(): Promise<ProvisionData> {
  const problem = hostProblem();
  if (problem) throw new Error(problem);
  const token = await setRuntime(props.device.id, 'real', host.value.trim());
  if (!token) throw new Error('伺服器沒有回傳權杖。');
  return {
    ssid: ssid.value,
    password: wifiPassword.value,
    host: host.value.trim(),
    port: state.serverInfo?.mqttPort ?? 1883,
    deviceId: props.device.id,
    token,
  };
}

async function writeToBoard() {
  error.value = '';
  progress.value = '';
  busy.value = true;
  try {
    if (hostProblem()) throw new Error(hostProblem());
    // 先讓使用者選序列埠（必須在按鈕點擊的當下進行），選好才切換裝置、核發權杖。
    const serial = (navigator as unknown as { serial: { requestPort(): Promise<SerialPortLike> } }).serial;
    let port: SerialPortLike;
    try {
      port = await serial.requestPort();
    } catch {
      throw new Error('沒有選擇序列埠。請再按一次，並在跳出的清單中選擇你的板子。');
    }
    const data = await issue();
    await provisionOverSerial(port, data, { onProgress: (m) => (progress.value = m) });
    wifiPassword.value = '';
    step.value = 'waiting';
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
    progress.value = '';
  }
}

/** 瀏覽器不支援序列埠時的替代方式：顯示設定字串，讓使用者自己貼到序列埠工具。 */
async function showManualLine() {
  error.value = '';
  busy.value = true;
  try {
    manualLine.value = buildProvisionLine(await issue());
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

async function backToVirtual() {
  if (!confirm(`要把「${props.device.name}」切回虛擬板嗎？實體板會被中斷連線，之後要再用它需要重新寫入連線設定。`)) return;
  error.value = '';
  try {
    await setRuntime(props.device.id, 'virtual');
    step.value = 'idle';
    manualLine.value = '';
  } catch (err) {
    error.value = messageOf(err);
  }
}

async function update() {
  error.value = '';
  otaMessage.value = '';
  try {
    const { version } = await sendOta(props.device.id);
    otaMessage.value = `已通知板子更新到 ${version}。板子會自行下載、重新開機，約一分鐘後這裡的版本會改變；期間會短暫離線。`;
  } catch (err) {
    error.value = messageOf(err);
  }
}
</script>

<template>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>

  <!-- 目前狀態 -->
  <section v-if="step === 'idle'" class="card" data-testid="board-status">
    <template v-if="device.runtime === 'virtual'">
      <h2>目前是虛擬板</h2>
      <p class="muted">它在伺服器裡照你的設定運作，不需要硬體。測試滿意後，可以把同一份設定搬到真的板子上——接線、名稱、之後的排程都會沿用。</p>
      <button class="primary" type="button" @click="start('wire')">搬到實體板</button>
    </template>
    <template v-else>
      <h2>目前是實體板</h2>
      <dl class="facts">
        <dt>狀態</dt>
        <dd>{{ device.online ? '在線' : '離線' }}</dd>
        <dt>韌體版本</dt>
        <dd data-testid="firmware-version">{{ device.hello?.firmware ?? '尚未回報' }}</dd>
        <dt>晶片</dt>
        <dd>{{ device.hello?.chip ?? '尚未回報' }}</dd>
        <dt>連到伺服器的位址</dt>
        <dd>{{ device.serverHost ?? '未記錄' }}</dd>
      </dl>
      <p v-if="!device.online" class="muted small">板子離線時，網站顯示的是它最後回報的狀態。確認板子有通電、WiFi 正常；若換了 WiFi 或換了一塊板子，請重新寫入連線設定。</p>
      <div v-if="updateAvailable" class="stack">
        <p class="notice info">有新的韌體 {{ firmware?.version }}（板子目前是 {{ device.hello?.firmware }}）。</p>
        <button type="button" @click="update">無線更新韌體</button>
      </div>
      <p v-if="otaMessage" class="notice info" role="status">{{ otaMessage }}</p>
      <div class="row">
        <button type="button" @click="start('flash')">重新燒錄或寫入連線設定</button>
        <button type="button" @click="backToVirtual">切回虛擬板</button>
      </div>
    </template>
  </section>

  <!-- 搬到實體板的步驟 -->
  <section v-else class="card" data-testid="wizard">
    <ol class="steps" aria-label="步驟">
      <li :aria-current="step === 'wire' ? 'step' : undefined">接線</li>
      <li :aria-current="step === 'flash' ? 'step' : undefined">燒錄韌體</li>
      <li :aria-current="step === 'connect' ? 'step' : undefined">連線設定</li>
      <li :aria-current="step === 'waiting' ? 'step' : undefined">上線</li>
    </ol>

    <template v-if="step === 'wire'">
      <h2>第 1 步：照接線清單把元件接到板子上</h2>
      <p v-if="device.config.components.length === 0" class="notice warning">這塊板子還沒有設定任何元件。可以先搬過去、之後再加，也可以先回「接線」分頁加好。</p>
      <p v-else>這塊板子設定了 {{ device.config.components.length }} 個元件。「接線」分頁最下面有逐步清單，寫明每條線接到板子的哪一支腳。</p>
      <p class="notice warning">接線時請先拔掉板子的 USB 線，全部接好、檢查過再插上。</p>
      <div class="row">
        <button type="button" @click="emit('wiring')">去看接線清單</button>
        <button class="primary" type="button" @click="start('flash')">已經接好，下一步</button>
        <button class="link" type="button" @click="step = 'idle'">取消</button>
      </div>
    </template>

    <template v-else-if="step === 'flash'">
      <h2>第 2 步：把韌體燒進板子</h2>
      <p>用 USB 線把板子接到<strong>這台電腦</strong>，然後按下面的按鈕。每塊板子只需要燒一次，之後可以無線更新。</p>
      <p v-if="!firmware?.available" class="notice warning">這台伺服器上沒有韌體檔，無法從網頁燒錄。請參考 docs/DEPLOY.md 的「韌體檔」一節；已經用其他方式燒好的板子可以直接下一步。</p>
      <p v-else-if="!chipSupported" class="notice warning">沒有適用於「{{ board?.title }}」的韌體檔。</p>
      <p v-else-if="!canSerial" class="notice warning">這個瀏覽器不能直接連接 USB 裝置。請在電腦上改用 Chrome 或 Edge 開啟這個頁面（手機與 Firefox、Safari 都不行）。</p>
      <!-- 下面的 slot 是網頁元件（Web Components）的標準屬性，不是 Vue 已淘汰的 slot 語法。 -->
      <!-- eslint-disable vue/no-deprecated-slot-attribute -->
      <esp-web-install-button v-else manifest="/firmware/manifest.json">
        <button slot="activate" class="primary" type="button">燒錄韌體 {{ firmware.version }}</button>
        <span slot="unsupported">這個瀏覽器不支援從網頁燒錄。</span>
        <span slot="not-allowed">網頁燒錄需要用 https 或 localhost 開啟這個頁面。</span>
      </esp-web-install-button>
      <!-- eslint-enable vue/no-deprecated-slot-attribute -->
      <p class="muted small">燒錄時若清單裡看不到板子，多半是 USB 線只能充電不能傳資料，或電腦缺少驅動程式（CP210x 或 CH340）。</p>
      <div class="row">
        <button type="button" @click="start('connect')">已經燒好，下一步</button>
        <button class="link" type="button" @click="step = 'idle'">取消</button>
      </div>
    </template>

    <template v-else-if="step === 'connect'">
      <h2>第 3 步：告訴板子要連哪個 WiFi、哪台伺服器</h2>
      <form class="stack" @submit.prevent="canSerial ? writeToBoard() : showManualLine()">
        <label>
          WiFi 名稱
          <input v-model="ssid" type="text" name="ssid" required maxlength="32" autocapitalize="none" autocomplete="off" />
          <span class="muted small">板子只支援 2.4GHz 的 WiFi，連不上 5GHz。</span>
        </label>
        <label>
          WiFi 密碼
          <input v-model="wifiPassword" type="password" name="wifi-password" maxlength="63" autocomplete="off" />
          <span class="muted small">只會從這個瀏覽器直接寫進板子，不會傳到伺服器，也不會被儲存。</span>
        </label>
        <label>
          伺服器位址
          <input v-model="host" type="text" name="host" required maxlength="128" autocapitalize="none" placeholder="例如 192.168.1.10" />
          <span class="muted small">
            填執行這個網站的電腦在家裡網路上的 IP。板子和那台電腦要連同一個路由器。
            <template v-if="state.serverInfo?.addresses.length && !state.serverInfo.publicHost">
              伺服器偵測到的位址：{{ state.serverInfo.addresses.join('、') }}（若伺服器跑在 Docker 裡，這不是正確的位址）。
            </template>
          </span>
        </label>
        <p class="notice warning">
          按下後，「{{ device.name }}」會從虛擬板切換成實體板：虛擬板停止，裝置會顯示離線，直到真的板子連上來。設定、名稱與目前的開關狀態都會保留。
        </p>
        <p v-if="progress" class="notice info" role="status">{{ progress }}</p>
        <div class="row">
          <button class="primary" type="submit" :disabled="busy">{{ canSerial ? '寫入板子' : '產生設定字串' }}</button>
          <button class="link" type="button" @click="step = 'idle'">取消</button>
        </div>
      </form>
      <div v-if="manualLine" class="stack">
        <p>這個瀏覽器不能直接連接 USB 裝置。請用任何序列埠工具（115200 baud）把下面這一整行送給板子，結尾要換行：</p>
        <textarea readonly rows="5" aria-label="設定字串" :value="manualLine"></textarea>
        <p class="notice warning">這一行含有 WiFi 密碼和這塊板子的連線權杖，不要貼到別的地方。</p>
        <button class="primary" type="button" @click="step = 'waiting'">已經送出，下一步</button>
      </div>
    </template>

    <template v-else>
      <template v-if="device.online && device.runtime === 'real'">
        <h2>完成：實體板已經上線</h2>
        <p>「{{ device.name }}」現在由真的板子執行。到「操作」分頁試試看，開關應該會讓實際的元件動作。</p>
        <button class="primary" type="button" @click="step = 'idle'">好</button>
      </template>
      <template v-else>
        <h2>第 4 步：等板子連上來</h2>
        <p role="status">板子正在重新開機並連接 WiFi，通常需要 10 到 20 秒…</p>
        <div v-if="slow" class="stack">
          <p class="notice warning">板子還沒有連上來。常見的原因：</p>
          <ul class="plain">
            <li>WiFi 名稱或密碼打錯（大小寫有差）。</li>
            <li>那個 WiFi 是 5GHz 的，板子只能連 2.4GHz。</li>
            <li>伺服器位址不對，或這台電腦的防火牆擋住了 {{ state.serverInfo?.mqttPort ?? 1883 }} 埠。</li>
            <li>板子和這台電腦不在同一個網路。</li>
          </ul>
        </div>
        <div class="row">
          <button type="button" @click="start('connect')">重新寫入連線設定</button>
          <button type="button" @click="backToVirtual">放棄，切回虛擬板</button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.steps { display: flex; gap: 0.4rem; list-style: none; margin: 0; padding: 0; font-size: 0.8rem; counter-reset: step; }
.steps li { flex: 1; text-align: center; padding: 0.3rem 0.2rem; border-radius: 8px; background: var(--line); color: var(--muted); counter-increment: step; }
.steps li::before { content: counter(step) '. '; }
.steps li[aria-current='step'] { background: var(--accent); color: var(--accent-text); font-weight: 700; }
.facts { display: grid; grid-template-columns: auto 1fr; gap: 0.3rem 1rem; margin: 0; }
.facts dt { color: var(--muted); }
.facts dd { margin: 0; }
textarea { width: 100%; font-family: ui-monospace, monospace; font-size: 0.8rem; padding: 0.5rem; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--text); word-break: break-all; }
ul.plain { margin: 0; padding-left: 1.3rem; display: grid; gap: 0.3rem; font-size: 0.92rem; }
.notice.info { background: color-mix(in srgb, var(--accent) 12%, transparent); }
</style>
