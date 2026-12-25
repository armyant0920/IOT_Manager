<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { acceptsVirtualInput, stateFields, type ComponentConfig, type DeviceView } from '@iot/core';
import { messageOf } from '../api';
import { boardOf, componentDef, sendCommand, simulate } from '../store';
import HistoryChart from './HistoryChart.vue';

const props = defineProps<{ device: DeviceView; component: ComponentConfig }>();
const emit = defineEmits<{ remove: [] }>();

const def = computed(() => componentDef(props.component.type));
const state = computed(() => props.device.states[props.component.id]?.state as Record<string, unknown> | undefined);
const canControl = computed(() => props.device.online);
const canSimulate = computed(() => props.device.runtime === 'virtual' && acceptsVirtualInput(props.component.type));
const error = ref('');
const pending = ref(false);
const showHistory = ref(false);
// 原始讀值與比例是同一件事的兩種寫法，圖表只畫比例。
const historyFields = computed(() => (def.value ? stateFields(def.value).filter((f) => !(props.component.type === 'analog' && f.field === 'raw')) : []));

const pinText = computed(() => {
  const board = boardOf(props.device);
  return Object.values(props.component.pins)
    .map((gpio) => board?.pins.find((p) => p.kind === 'gpio' && p.gpio === gpio)?.label ?? String(gpio))
    .map((label) => `腳位 ${label}`)
    .join('、');
});

const on = computed(() => state.value?.on === true);
const temperature = computed(() => Number(state.value?.temperature ?? NaN));
const humidity = computed(() => Number(state.value?.humidity ?? NaN));
const ratio = computed(() => Number(state.value?.ratio ?? NaN));
const percent = computed(() => (Number.isFinite(ratio.value) ? Math.round(ratio.value * 100) : 0));

// 狀態一更新就解除「處理中」，讓開關可以再按。
watch(state, () => (pending.value = false));

async function run(action: () => Promise<unknown>, waitForState = true) {
  error.value = '';
  pending.value = waitForState;
  try {
    await action();
  } catch (err) {
    pending.value = false;
    error.value = messageOf(err);
  }
}

const command = (name: string, args: Record<string, unknown> = {}) =>
  run(() => sendCommand(props.device.id, props.component.id, name, args));
const input = (values: Record<string, unknown>) =>
  run(() => simulate(props.device.id, props.component.id, values), false);
const numberOf = (ev: Event) => Number((ev.target as HTMLInputElement).value);
</script>

<template>
  <article class="card" :data-component="component.id" :data-type="component.type">
    <div class="row">
      <div class="grow">
        <h2>{{ device.labels[component.id] ?? component.id }}</h2>
        <p class="muted small">{{ def?.title ?? component.type }} · {{ pinText }}</p>
      </div>
      <button class="link" type="button" :aria-label="`移除 ${component.id}`" @click="emit('remove')">移除</button>
    </div>

    <p v-if="!state" class="muted">等待裝置回報…</p>

    <template v-else-if="component.type === 'relay'">
      <div class="row">
        <p class="grow value" data-testid="relay-state">{{ on ? '開' : '關' }}</p>
        <button
          class="toggle" type="button" role="switch" :aria-checked="on" :aria-label="`${component.id} 開關`"
          :disabled="!canControl || pending" @click="command('set', { on: !on })"
        ></button>
      </div>
    </template>

    <template v-else-if="component.type === 'buzzer'">
      <div class="row">
        <p class="grow value" data-testid="buzzer-state">{{ on ? '響鈴中' : '安靜' }}</p>
        <button type="button" :disabled="!canControl" @click="command('beep', { durationMs: 1000 })">響一聲</button>
      </div>
    </template>

    <template v-else-if="component.type === 'switch'">
      <p class="value" data-testid="switch-state">{{ on ? '開' : '關' }}</p>
      <div v-if="canSimulate" class="simbox">
        <span class="label">模擬</span>
        <button class="sim" type="button" @click="input({ on: !on })">假裝{{ on ? '放開／關上' : '按下／打開' }}</button>
      </div>
    </template>

    <template v-else-if="component.type === 'dht22'">
      <div class="readings">
        <p class="value" data-testid="temperature">{{ temperature.toFixed(1) }}<small> °C</small></p>
        <p class="value" data-testid="humidity">{{ humidity.toFixed(0) }}<small> %</small></p>
      </div>
      <div v-if="canSimulate" class="simbox">
        <span class="label">模擬</span>
        <label>
          溫度
          <input type="range" min="-10" max="50" step="0.5" :value="temperature" :aria-label="`${component.id} 模擬溫度`" @change="input({ temperature: numberOf($event) })" />
        </label>
        <label>
          溼度
          <input type="range" min="0" max="100" step="1" :value="humidity" :aria-label="`${component.id} 模擬溼度`" @change="input({ humidity: numberOf($event) })" />
        </label>
      </div>
    </template>

    <template v-else-if="component.type === 'analog'">
      <p class="value" data-testid="analog-percent">{{ percent }}<small> %</small></p>
      <div class="meter" aria-hidden="true"><div :style="{ width: `${percent}%` }"></div></div>
      <div v-if="canSimulate" class="simbox">
        <span class="label">模擬</span>
        <label>
          讀值
          <input type="range" min="0" max="100" step="1" :value="percent" :aria-label="`${component.id} 模擬讀值`" @change="input({ ratio: numberOf($event) / 100 })" />
        </label>
      </div>
    </template>

    <pre v-else class="small">{{ state }}</pre>

    <p v-if="state && !canControl" class="muted small">裝置離線，顯示的是最後一次回報的狀態。</p>

    <button v-if="historyFields.length > 0" class="link history-toggle" type="button" :aria-expanded="showHistory" @click="showHistory = !showHistory">
      {{ showHistory ? '收起歷史' : '看歷史' }}
    </button>
    <template v-if="showHistory">
      <HistoryChart v-for="f in historyFields" :key="f.field" :device-id="device.id" :component-id="component.id" :field="f" />
    </template>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  </article>
</template>

<style scoped>
.history-toggle { justify-self: start; }
</style>
