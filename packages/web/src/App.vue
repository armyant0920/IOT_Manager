<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { signOut, state } from './store';

const router = useRouter();
const signedIn = computed(() => state.auth?.authenticated === true);

async function logout() {
  await signOut();
  await router.push({ name: 'login' });
}
</script>

<template>
  <header class="topbar">
    <RouterLink class="brand" to="/">IOT Manager</RouterLink>
    <span v-if="signedIn && state.live === 'retrying'" class="pill warn" role="status">連線中斷，重新連線中…</span>
    <button v-if="signedIn" class="link" type="button" @click="logout">登出</button>
  </header>
  <main>
    <RouterView />
  </main>
  <nav v-if="signedIn" class="tabbar" aria-label="主選單">
    <RouterLink to="/" :class="{ current: $route.name === 'devices' || $route.name === 'device' }">裝置</RouterLink>
    <RouterLink to="/rules" :class="{ current: String($route.name).startsWith('rule') }">規則</RouterLink>
    <RouterLink to="/notifications" :class="{ current: $route.name === 'notifications' }">
      通知<span v-if="state.unread > 0" class="badge" :aria-label="`${state.unread} 則未讀`">{{ state.unread > 99 ? '99+' : state.unread }}</span>
    </RouterLink>
    <RouterLink to="/settings" :class="{ current: $route.name === 'settings' }">設定</RouterLink>
  </nav>
</template>
