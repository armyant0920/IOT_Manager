<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { Issue } from '@iot/core';
import { messageOf } from '../api';
import AddComponentForm from '../components/AddComponentForm.vue';
import ComponentCard from '../components/ComponentCard.vue';
import StatusPills from '../components/StatusPills.vue';
import { boardOf, deleteDevice, deviceById, saveComponents } from '../store';

const props = defineProps<{ id: string }>();
const router = useRouter();
const device = computed(() => deviceById(props.id));
const dialog = ref<HTMLDialogElement>();
const adding = ref(false);
const warnings = ref<Issue[]>([]);
const error = ref('');

function openAdd() {
  adding.value = true;
  dialog.value?.showModal();
}
function closeAdd(result: Issue[] = []) {
  dialog.value?.close();
  adding.value = false;
  warnings.value = result;
}

async function removeComponent(componentId: string) {
  if (!device.value || !confirm(`要移除「${componentId}」嗎？`)) return;
  error.value = '';
  try {
    warnings.value = await saveComponents(device.value.id, device.value.config.components.filter((c) => c.id !== componentId));
  } catch (err) {
    error.value = messageOf(err);
  }
}

async function removeDevice() {
  if (!device.value || !confirm(`要刪除「${device.value.name}」嗎？它的設定和紀錄都會消失。`)) return;
  try {
    await deleteDevice(device.value.id);
    await router.push({ name: 'devices' });
  } catch (err) {
    error.value = messageOf(err);
  }
}
</script>

<template>
  <RouterLink to="/" class="small">← 所有裝置</RouterLink>

  <section v-if="!device" class="card empty">
    <h2>找不到這台裝置</h2>
    <p class="muted">它可能已經被刪除。</p>
  </section>

  <template v-else>
    <header class="stack" style="gap: 0.35rem">
      <div class="row">
        <h1 class="grow">{{ device.name }}</h1>
        <StatusPills :device="device" />
      </div>
      <p class="muted small">{{ boardOf(device)?.title ?? device.boardId }}</p>
    </header>

    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <ul v-if="warnings.length" class="issues" aria-label="接線提醒">
      <li v-for="(w, i) in warnings" :key="i" class="notice warning">{{ w.message }}</li>
    </ul>

    <section v-if="device.config.components.length === 0" class="card empty">
      <h2>這塊板子還沒接任何元件</h2>
      <p class="muted">接上繼電器、感測器等元件後，就能在這裡操作和查看。</p>
      <button class="primary" type="button" @click="openAdd">接上第一個元件</button>
    </section>

    <div v-else class="grid">
      <ComponentCard
        v-for="c in device.config.components" :key="c.id" :device="device" :component="c"
        @remove="removeComponent(c.id)"
      />
    </div>

    <div class="row">
      <button v-if="device.config.components.length > 0" class="primary" type="button" @click="openAdd">＋ 接上元件</button>
      <span class="grow"></span>
      <button class="danger" type="button" @click="removeDevice">刪除裝置</button>
    </div>

    <dialog ref="dialog" aria-labelledby="add-component-title" @close="adding = false">
      <AddComponentForm v-if="adding" :device="device" @done="closeAdd" @cancel="closeAdd()" />
    </dialog>
  </template>
</template>
