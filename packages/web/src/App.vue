<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { CONTRACT_VERSION } from '@iot/core';
import { fetchHealth } from './api';

type State = 'loading' | 'ok' | 'error';
const state = ref<State>('loading');
const message = ref('連線中…');

onMounted(async () => {
  try {
    const health = await fetchHealth();
    if (health.contractVersion !== CONTRACT_VERSION) {
      state.value = 'error';
      message.value = `前後端合約版本不一致（網頁 ${CONTRACT_VERSION}，伺服器 ${health.contractVersion}），請重新整理`;
      return;
    }
    state.value = 'ok';
    message.value = '伺服器運作中';
  } catch (err) {
    state.value = 'error';
    message.value = `無法連上伺服器：${err instanceof Error ? err.message : String(err)}`;
  }
});
</script>

<template>
  <main>
    <h1>IOT Manager</h1>
    <p class="status" :data-state="state" role="status">
      <span class="dot" aria-hidden="true"></span>
      <span>{{ message }}</span>
    </p>
  </main>
</template>
