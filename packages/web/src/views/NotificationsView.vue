<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { messageOf } from '../api';
import { disablePush, enablePush, pushStatus, type PushStatus } from '../push';
import { markNotificationsRead, state } from '../store';

const status = ref<PushStatus>('unsupported');
const error = ref('');
const busy = ref(false);
const timeOf = (ms: number) => new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

onMounted(async () => {
  status.value = await pushStatus().catch(() => 'unsupported' as const);
});

async function toggle() {
  error.value = '';
  busy.value = true;
  try {
    if (status.value === 'on') await disablePush();
    else await enablePush();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    status.value = await pushStatus().catch(() => 'unsupported' as const);
    busy.value = false;
  }
}
</script>

<template>
  <div class="row">
    <h1 class="grow">通知</h1>
    <button v-if="state.unread > 0" type="button" @click="markNotificationsRead">全部標為已讀</button>
  </div>

  <section class="card" data-testid="push-card">
    <h2>手機的系統通知</h2>
    <template v-if="status === 'unsupported'">
      <p class="muted small">這個瀏覽器目前不能接收系統通知。需要用 https 開啟網站（見部署說明的「從外面連回家」）；iPhone 還要先把網站「加到主畫面」再從主畫面開啟。網站開著的時候，通知仍會出現在這一頁。</p>
    </template>
    <template v-else-if="status === 'denied'">
      <p class="muted small">你之前封鎖了這個網站的通知。要開啟的話，請到瀏覽器的網站設定中把「通知」改成允許。</p>
    </template>
    <template v-else>
      <p class="muted small">{{ status === 'on' ? '這個裝置已開啟：規則發出通知時，即使沒開著網站也會收到。' : '開啟後，規則發出通知時，即使沒開著網站也會收到。每個裝置（手機、電腦）要各自開啟。' }}</p>
      <button type="button" :class="{ primary: status === 'off' }" :disabled="busy" @click="toggle">{{ status === 'on' ? '在這個裝置關閉' : '在這個裝置開啟' }}</button>
    </template>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  </section>

  <section v-if="state.notifications.length === 0" class="card empty">
    <h2>還沒有通知</h2>
    <p class="muted">在規則的動作裡加上「通知我」，執行時就會出現在這裡。</p>
  </section>
  <ul v-else class="list" aria-label="通知列表">
    <li v-for="n in state.notifications" :key="n.id" class="card" :class="{ unread: !n.read }">
      <div class="row">
        <h2 class="grow">{{ n.title }}</h2>
        <span class="muted small">{{ timeOf(n.createdAt) }}</span>
      </div>
      <p>{{ n.body }}</p>
    </li>
  </ul>
</template>

<style scoped>
.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
.unread { border-left: 4px solid var(--accent); }
</style>
