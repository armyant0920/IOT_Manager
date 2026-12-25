<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { messageOf } from '../api';
import { signIn, state } from '../store';

const router = useRouter();
const setup = computed(() => state.auth?.setupRequired === true);
const unreachable = computed(() => state.auth === undefined);
const username = ref('');
const password = ref('');
const confirm = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  error.value = '';
  if (setup.value && password.value !== confirm.value) {
    error.value = '兩次輸入的密碼不一樣。';
    return;
  }
  busy.value = true;
  try {
    await signIn(setup.value ? 'setup' : 'login', username.value.trim(), password.value);
    await router.push({ name: 'devices' });
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section v-if="unreachable" class="card">
    <h1>連不上伺服器</h1>
    <p class="muted">請確認伺服器是否開著，然後重新整理這個頁面。</p>
  </section>
  <form v-else class="card" @submit.prevent="submit">
    <h1>{{ setup ? '第一次使用：建立管理者帳號' : '登入' }}</h1>
    <p v-if="setup" class="muted small">這個帳號是唯一能管理裝置的人。密碼至少 8 個字。</p>
    <label>
      帳號
      <input v-model="username" type="text" name="username" autocomplete="username" autocapitalize="none" required maxlength="64" />
    </label>
    <label>
      密碼
      <input v-model="password" type="password" name="password" :autocomplete="setup ? 'new-password' : 'current-password'" required :minlength="setup ? 8 : 1" maxlength="256" />
    </label>
    <label v-if="setup">
      再輸入一次密碼
      <input v-model="confirm" type="password" name="confirm" autocomplete="new-password" required minlength="8" maxlength="256" />
    </label>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <button class="primary" type="submit" :disabled="busy">{{ setup ? '建立帳號' : '登入' }}</button>
  </form>
</template>
