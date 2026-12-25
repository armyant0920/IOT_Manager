<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { messageOf } from '../api';
import StatusPills from '../components/StatusPills.vue';
import { boardOf, createDevice, state } from '../store';

const router = useRouter();
const dialog = ref<HTMLDialogElement>();
const name = ref('');
const boardId = ref('');
const error = ref('');
const busy = ref(false);
const boards = computed(() => state.catalog?.boards ?? []);
const selectedBoard = computed(() => boards.value.find((b) => b.id === boardId.value));

function open() {
  name.value = '';
  error.value = '';
  boardId.value = boardId.value || (boards.value[0]?.id ?? '');
  dialog.value?.showModal();
}

async function submit() {
  error.value = '';
  busy.value = true;
  try {
    const device = await createDevice(name.value.trim(), boardId.value);
    dialog.value?.close();
    await router.push({ name: 'device', params: { id: device.id } });
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <h1>我的裝置</h1>

  <section v-if="state.devices.length === 0" class="card empty">
    <h2>還沒有任何裝置</h2>
    <p class="muted">先新增一塊虛擬板：不需要任何硬體，馬上就能在這裡接上元件、操作看看。</p>
    <button class="primary" type="button" @click="open">新增虛擬板</button>
  </section>

  <div v-else class="grid">
    <RouterLink v-for="d in state.devices" :key="d.id" class="device-link" :to="{ name: 'device', params: { id: d.id } }">
      <div class="card" :data-device="d.id">
        <div class="row">
          <h2 class="grow">{{ d.name }}</h2>
          <StatusPills :device="d" />
        </div>
        <p class="muted small">
          {{ boardOf(d)?.title ?? d.boardId }} ·
          {{ d.config.components.length === 0 ? '尚未接上元件' : `${d.config.components.length} 個元件` }}
        </p>
      </div>
    </RouterLink>
  </div>

  <button v-if="state.devices.length > 0" class="primary fab" type="button" @click="open">＋ 新增虛擬板</button>

  <dialog ref="dialog" aria-labelledby="add-device-title">
    <form class="stack" @submit.prevent="submit">
      <h2 id="add-device-title">新增虛擬板</h2>
      <p class="muted small">虛擬板會照你的設定運作，但不需要真的板子。測試滿意後再把同一份設定搬到實體板。</p>
      <label>
        名稱
        <input v-model="name" type="text" name="name" required maxlength="64" placeholder="例如：客廳、陽台澆水" />
      </label>
      <label>
        板子型號
        <select v-model="boardId" name="boardId" required>
          <option v-for="b in boards" :key="b.id" :value="b.id">{{ b.title }}</option>
        </select>
      </label>
      <p v-if="selectedBoard" class="muted small">{{ selectedBoard.description }}</p>
      <p v-if="error" class="notice error" role="alert">{{ error }}</p>
      <div class="row">
        <button type="button" class="grow" @click="dialog?.close()">取消</button>
        <button type="submit" class="primary grow" :disabled="busy">建立</button>
      </div>
    </form>
  </dialog>
</template>
