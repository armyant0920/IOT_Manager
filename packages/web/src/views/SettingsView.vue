<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { describeRule, extractJsonObject, rulePrompt, validateRule, type RuleDefinition } from '@iot/core';
import { messageOf, request } from '../api';
import { saveRule, state } from '../store';

interface TokenView {
  id: number;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

const tokens = ref<TokenView[]>([]);
const extensionAvailable = ref(false);
const tokenName = ref('Claude 桌面版');
const newToken = ref('');
const error = ref('');
const copied = ref('');
const busy = ref(false);
const timeOf = (ms: number) => new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

async function load() {
  const [list, info] = await Promise.all([
    request<{ tokens: TokenView[] }>('GET', '/api/tokens'),
    request<{ available: boolean }>('GET', '/api/extension/info'),
  ]);
  tokens.value = list.tokens;
  extensionAvailable.value = info.available;
}
onMounted(() => load().catch((err: unknown) => (error.value = messageOf(err))));

async function createToken() {
  error.value = '';
  busy.value = true;
  try {
    const res = await request<{ token: string }>('POST', '/api/tokens', { name: tokenName.value.trim() || 'Claude 桌面版' });
    newToken.value = res.token;
    await load();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

async function revoke(token: TokenView) {
  if (!confirm(`要作廢「${token.name}」嗎？使用這組權杖的擴充套件會立刻連不上。`)) return;
  error.value = '';
  try {
    await request('DELETE', `/api/tokens/${token.id}`);
    newToken.value = '';
    await load();
  } catch (err) {
    error.value = messageOf(err);
  }
}

async function copy(text: string, what: string) {
  copied.value = '';
  try {
    await navigator.clipboard.writeText(text);
    copied.value = `已複製${what}。`;
  } catch {
    copied.value = `無法自動複製，請手動選取${what}後複製。`;
  }
}

// ---------- 不裝擴充套件的做法 ----------
const prompt = computed(() => rulePrompt(state.devices, state.rules));
const reply = ref('');
const imported = ref<RuleDefinition>();
const importIssues = ref<string[]>([]);
const importMessage = ref('');

function checkReply() {
  imported.value = undefined;
  importMessage.value = '';
  const json = extractJsonObject(reply.value);
  if (json === undefined) {
    importIssues.value = ['在貼上的內容裡找不到規則（一段 { … } 的 JSON）。請確認複製了 AI 回覆中的程式碼區塊。'];
    return;
  }
  const result = validateRule(json, state.devices);
  importIssues.value = result.ok ? [] : result.issues;
  if (result.ok) imported.value = result.rule;
}

async function saveImported() {
  if (!imported.value) return;
  error.value = '';
  try {
    const rule = await saveRule(undefined, imported.value);
    importMessage.value = `已建立規則「${rule.name}」，可以到「規則」分頁查看或測試。`;
    imported.value = undefined;
    reply.value = '';
  } catch (err) {
    error.value = messageOf(err);
  }
}
</script>

<template>
  <h1>設定</h1>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>

  <section class="card" aria-labelledby="ai-title">
    <h2 id="ai-title">讓 Claude 幫你操作</h2>
    <p class="muted small">
      安裝擴充套件後，在 Claude 桌面版用說的就能新增裝置、接元件、建立規則，例如：「幫我在陽台做自動澆水，土太乾就開水泵 10 秒」。
      使用的是你的 Claude 訂閱。Claude 做的每個動作都會經過這裡的檢查；刪除裝置、搬到實體板、更新韌體仍然只有你能在網站上操作。
    </p>
    <ol class="steps">
      <li>
        <strong>下載擴充套件</strong>
        <a v-if="extensionAvailable" class="btn" href="/api/extension" download="iot-manager.mcpb">下載 iot-manager.mcpb</a>
        <span v-else class="muted small">這台伺服器沒有附擴充套件檔（用 Docker 映像執行時才會有，見部署說明）。</span>
      </li>
      <li>
        <strong>安裝</strong>
        <span class="small">打開 Claude 桌面版 → 設定 → 桌面應用程式 →「擴充功能」旁的「管理」，把下載的檔案拖進去。</span>
      </li>
      <li>
        <strong>產生連線權杖，貼到擴充套件的設定</strong>
        <form class="row" @submit.prevent="createToken">
          <label class="grow">
            用途（方便你日後辨認）
            <input v-model="tokenName" type="text" name="token-name" maxlength="40" required />
          </label>
          <button class="primary" type="submit" :disabled="busy" style="align-self: end">產生連線權杖</button>
        </form>
        <div v-if="newToken" class="stack new-token" data-testid="new-token">
          <p class="notice warning">這組權杖只會顯示這一次。請現在複製，貼到擴充套件設定的「連線權杖」欄位。它等同一把鑰匙，不要貼到別的地方。</p>
          <code>{{ newToken }}</code>
          <button type="button" @click="copy(newToken, '權杖')">複製權杖</button>
        </div>
      </li>
      <li>
        <strong>開始使用</strong>
        <span class="small">在 Claude 桌面版開一個新對話，直接說你想做什麼。網站位址若不是 http://localhost:3000，記得在擴充套件設定裡改。</span>
      </li>
    </ol>
    <p v-if="copied" class="notice info" role="status">{{ copied }}</p>

    <template v-if="tokens.length > 0">
      <h3>已產生的權杖</h3>
      <ul class="tokens" aria-label="連線權杖">
        <li v-for="t in tokens" :key="t.id" class="row">
          <span class="grow">
            {{ t.name }}
            <span class="muted small" style="display: block">建立於 {{ timeOf(t.createdAt) }} · {{ t.lastUsedAt ? `上次使用 ${timeOf(t.lastUsedAt)}` : '還沒用過' }}</span>
          </span>
          <button class="danger" type="button" :aria-label="`作廢 ${t.name}`" @click="revoke(t)">作廢</button>
        </li>
      </ul>
    </template>
  </section>

  <section class="card" aria-labelledby="manual-title">
    <h2 id="manual-title">不裝擴充套件：複製貼上的做法</h2>
    <p class="muted small">適用於任何 AI 聊天工具。把說明貼給 AI、寫下你的需求，再把它回覆的規則貼回來。</p>
    <button type="button" @click="copy(prompt, '給 AI 的說明')">複製給 AI 的說明</button>
    <details>
      <summary class="small muted">看看會複製什麼（{{ prompt.length }} 個字，含你目前的裝置）</summary>
      <textarea readonly rows="8" aria-label="給 AI 的說明" :value="prompt"></textarea>
    </details>

    <label>
      貼上 AI 的回覆
      <textarea v-model="reply" rows="6" name="ai-reply" placeholder="把 AI 回覆的內容整段貼在這裡"></textarea>
    </label>
    <button type="button" :disabled="reply.trim() === ''" @click="checkReply">檢查</button>
    <ul v-if="importIssues.length" class="issues" aria-label="匯入的問題">
      <li v-for="(issue, i) in importIssues" :key="i" class="notice error">{{ issue }}</li>
    </ul>
    <div v-if="imported" class="stack" data-testid="import-preview">
      <p class="notice info">「{{ imported.name }}」會這樣運作：{{ describeRule(imported, state.devices) }}</p>
      <button class="primary" type="button" @click="saveImported">建立這條規則</button>
    </div>
    <p v-if="importMessage" class="notice info" role="status">{{ importMessage }}</p>
  </section>
</template>

<style scoped>
h3 { font-size: 0.95rem; margin: 0.5rem 0 0; }
.steps { margin: 0; padding-left: 1.3rem; display: grid; gap: 0.9rem; }
.steps li { display: grid; gap: 0.4rem; }
.tokens { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
.tokens li { padding: 0.5rem 0; border-top: 1px solid var(--line); }
code { display: block; padding: 0.6rem; border-radius: 10px; background: var(--bg); border: 1px solid var(--line); font-size: 0.8rem; word-break: break-all; user-select: all; }
textarea { width: 100%; font: inherit; font-size: 0.85rem; padding: 0.5rem; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
a.btn { border: 1px solid var(--accent); border-radius: 10px; min-height: 2.75rem; padding: 0.5rem 1rem; background: var(--accent); color: var(--accent-text); font-weight: 600; justify-self: start; }
summary { cursor: pointer; }
</style>
