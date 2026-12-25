<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { HistoryPoint, StateField } from '@iot/core';
import { messageOf } from '../api';
import { CHART, chartGeometry, formatValue, nearestDot } from '../chart';
import { loadHistory } from '../store';

const props = defineProps<{ deviceId: string; componentId: string; field: StateField }>();

const RANGES = [
  { hours: 1, label: '1 小時' },
  { hours: 24, label: '24 小時' },
  { hours: 168, label: '7 天' },
] as const;
const hours = ref<number>(24);
const points = ref<HistoryPoint[]>([]);
const end = ref(Date.now());
const loading = ref(true);
const error = ref('');
const hover = ref<{ x: number; y: number; point: HistoryPoint }>();

const start = computed(() => end.value - hours.value * 3600_000);
const geometry = computed(() => chartGeometry(points.value, props.field.kind, start.value, end.value));
const timeLabel = (ms: number) =>
  new Date(ms).toLocaleString('zh-TW', hours.value <= 24 ? { hour: '2-digit', minute: '2-digit' } : { month: 'numeric', day: 'numeric', hour: '2-digit' });
const fullTime = (ms: number) => new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const valueText = (p: HistoryPoint) => formatValue(p.value, props.field.kind);

async function load() {
  loading.value = true;
  error.value = '';
  hover.value = undefined;
  try {
    end.value = Date.now();
    points.value = await loadHistory(props.deviceId, props.componentId, props.field.field, hours.value);
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch([hours, () => props.componentId, () => props.field.field], load);

function onMove(ev: PointerEvent) {
  const svg = ev.currentTarget as SVGSVGElement;
  const rect = svg.getBoundingClientRect();
  hover.value = nearestDot(geometry.value.dots, ((ev.clientX - rect.left) / rect.width) * CHART.width);
}
// 提示框靠右邊時改往左放，避免超出圖表。
const tipX = computed(() => (hover.value && hover.value.x > CHART.width - 110 ? hover.value.x - 104 : (hover.value?.x ?? 0) + 6));
</script>

<template>
  <figure class="chart" :data-history="field.field">
    <figcaption class="row">
      <span class="grow small">{{ field.title }}</span>
      <span class="ranges" role="group" aria-label="時間範圍">
        <button v-for="r in RANGES" :key="r.hours" type="button" :aria-pressed="hours === r.hours" @click="hours = r.hours">{{ r.label }}</button>
      </span>
    </figcaption>

    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-else-if="!loading && points.length === 0" class="muted small empty">這段時間還沒有資料。</p>
    <svg
      v-else :viewBox="`0 0 ${CHART.width} ${CHART.height}`" role="img" :aria-label="`${field.title}最近 ${RANGES.find((r) => r.hours === hours)?.label} 的變化`"
      @pointermove="onMove" @pointerdown="onMove" @pointerleave="hover = undefined"
    >
      <g class="grid">
        <line v-for="t in geometry.yTicks" :key="t.y" :x1="CHART.left" :x2="CHART.width - CHART.right" :y1="t.y" :y2="t.y" />
      </g>
      <g class="axis">
        <text v-for="t in geometry.yTicks" :key="t.y" :x="CHART.left - 6" :y="t.y + 3.5" text-anchor="end">{{ t.label }}</text>
        <text :x="CHART.left" :y="CHART.height - 5" text-anchor="start">{{ timeLabel(start) }}</text>
        <text :x="CHART.width - CHART.right" :y="CHART.height - 5" text-anchor="end">現在</text>
      </g>
      <path class="line" :d="geometry.path" />
      <!-- 只有一個點時線畫不出來，用圓點表示。 -->
      <circle v-if="geometry.dots.length === 1" class="dot" :cx="geometry.dots[0]!.x" :cy="geometry.dots[0]!.y" r="4" />
      <g v-if="hover" class="hover" data-testid="chart-hover">
        <line :x1="hover.x" :x2="hover.x" :y1="CHART.top" :y2="CHART.height - CHART.bottom" />
        <circle :cx="hover.x" :cy="hover.y" r="4" />
        <g :transform="`translate(${tipX}, ${CHART.top})`">
          <rect width="98" height="32" rx="5" />
          <text x="7" y="13" class="tip-value">{{ valueText(hover.point) }}</text>
          <text x="7" y="26">{{ fullTime(hover.point.at) }}</text>
        </g>
      </g>
    </svg>

    <details v-if="points.length > 0">
      <summary class="small muted">以表格檢視（{{ points.length }} 筆）</summary>
      <table>
        <thead><tr><th scope="col">時間</th><th scope="col">{{ field.title }}</th></tr></thead>
        <tbody>
          <tr v-for="p in points" :key="p.at"><td>{{ fullTime(p.at) }}</td><td>{{ valueText(p) }}</td></tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>

<style scoped>
.chart { margin: 0; display: grid; gap: 0.4rem; }
svg { width: 100%; height: auto; display: block; touch-action: pan-y; }
.grid line { stroke: var(--line); stroke-width: 1; }
.axis text { font-size: 10px; fill: var(--muted); font-variant-numeric: tabular-nums; }
.line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.dot { fill: var(--accent); }
.hover line { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 3 3; }
.hover circle { fill: var(--accent); stroke: var(--surface); stroke-width: 2; }
.hover rect { fill: var(--surface); stroke: var(--line); }
.hover text { font-size: 9.5px; fill: var(--muted); }
.hover .tip-value { font-size: 11px; font-weight: 700; fill: var(--text); }
.ranges { display: inline-flex; gap: 0.25rem; }
.ranges button { min-height: 2rem; padding: 0.15rem 0.6rem; font-size: 0.8rem; }
.ranges button[aria-pressed='true'] { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
.empty { padding: 1.2rem 0; text-align: center; }
table { width: 100%; border-collapse: collapse; font-size: 0.85rem; margin-top: 0.4rem; }
th, td { text-align: left; padding: 0.25rem 0.4rem; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
summary { cursor: pointer; }
</style>
