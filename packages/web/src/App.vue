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
</template>
