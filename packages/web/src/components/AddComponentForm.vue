<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { pinChoices, suggestComponentId, type DeviceView, type Issue } from '@iot/core';
import { ApiFailure, messageOf } from '../api';
import { boardOf, saveComponents, state } from '../store';

const props = defineProps<{ device: DeviceView }>();
const emit = defineEmits<{ done: [warnings: Issue[]]; cancel: [] }>();

interface OptionField {
  key: string;
  title: string;
  description?: string;
  kind: 'boolean' | 'number';
  min?: number;
  max?: number;
}

const types = computed(() => state.catalog?.components ?? []);
const type = ref(types.value[0]?.type ?? '');
const def = computed(() => types.value.find((c) => c.type === type.value));
const id = ref('');
const pins = reactive<Record<string, number | ''>>({});
const options = reactive<Record<string, unknown>>({});
const error = ref('');
const issues = ref<Issue[]>([]);
const busy = ref(false);

const fields = computed<OptionField[]>(() => {
  const propsOf = (def.value?.options.properties ?? {}) as Record<string, Record<string, unknown>>;
  return Object.entries(propsOf).map(([key, s]) => ({
    key,
    title: String(s.title ?? key),
    ...(typeof s.description === 'string' ? { description: s.description } : {}),
    kind: s.type === 'boolean' ? ('boolean' as const) : ('number' as const),
    ...(typeof s.minimum === 'number' ? { min: s.minimum } : {}),
    ...(typeof s.maximum === 'number' ? { max: s.maximum } : {}),
  }));
});

// 換元件類型時，重設代號、腳位與選項（選項帶入合約定義的預設值）。
watch(
  def,
  (d) => {
    for (const k of Object.keys(pins)) delete pins[k];
    for (const k of Object.keys(options)) delete options[k];
    if (!d) return;
    id.value = suggestComponentId(d.type, props.device.config.components);
    for (const p of d.pins) pins[p.role] = '';
    const propsOf = (d.options.properties ?? {}) as Record<string, { default?: unknown }>;
    for (const [k, s] of Object.entries(propsOf)) options[k] = s.default;
  },
  { immediate: true },
);

// 使用者一改動表單，上一次送出的錯誤就不再適用。
watch([id, type, pins, options], () => {
  error.value = '';
  issues.value = [];
});

function choicesFor(role: string) {
  const board = boardOf(props.device);
  if (!board || !def.value) return [];
  const chosen: Record<string, number> = {};
  for (const [r, v] of Object.entries(pins)) if (r !== role && v !== '') chosen[r] = v;
  return pinChoices(board, props.device.config.components, { type: def.value.type, role, options: { ...options }, pins: chosen });
}

const selectedNotes = computed(() =>
  (def.value?.pins ?? []).flatMap((p) => {
    const choice = choicesFor(p.role).find((c) => c.gpio === pins[p.role]);
    return choice?.status === 'warning' && choice.reason ? [{ role: p.title, label: choice.label, reason: choice.reason }] : [];
  }),
);

async function submit() {
  error.value = '';
  issues.value = [];
  busy.value = true;
  try {
    const component = { id: id.value.trim(), type: type.value, pins: { ...pins }, options: { ...options } };
    const warnings = await saveComponents(props.device.id, [...props.device.config.components, component]);
    emit('done', warnings);
  } catch (err) {
    error.value = messageOf(err);
    if (err instanceof ApiFailure) issues.value = err.issues;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="stack" @submit.prevent="submit">
    <h2 id="add-component-title">接上一個元件</h2>
    <label>
      元件類型
      <select v-model="type" name="type" required>
        <option v-for="c in types" :key="c.type" :value="c.type">{{ c.title }}</option>
      </select>
    </label>
    <p v-if="def" class="muted small">{{ def.description }}</p>

    <label>
      代號
      <input v-model="id" type="text" name="id" required maxlength="32" pattern="[A-Za-z0-9_\-]+" autocapitalize="none" />
      <span class="muted small">只能用英文、數字、底線和連字號，例如 lamp、door1。</span>
    </label>

    <label v-for="p in def?.pins ?? []" :key="p.role">
      「{{ p.title }}」接到板子的哪一支腳
      <select v-model.number="pins[p.role]" :name="`pin-${p.role}`" required>
        <option value="" disabled>請選擇</option>
        <option v-for="c in choicesFor(p.role)" :key="c.gpio" :value="c.gpio" :disabled="c.status === 'error'">
          標示 {{ c.label }}{{ c.status === 'error' ? '（不能用）' : c.status === 'warning' ? '（要注意）' : '' }}
        </option>
      </select>
    </label>
    <p v-for="n in selectedNotes" :key="n.role" class="notice warning">標示 {{ n.label }} 的腳：{{ n.reason }}</p>

    <template v-for="f in fields" :key="f.key">
      <label v-if="f.kind === 'boolean'" class="check">
        <input v-model="options[f.key]" type="checkbox" :name="`option-${f.key}`" />
        <span>
          {{ f.title }}
          <span v-if="f.description" class="muted small" style="display: block">{{ f.description }}</span>
        </span>
      </label>
      <label v-else>
        {{ f.title }}
        <input v-model.number="options[f.key]" type="number" :name="`option-${f.key}`" :min="f.min" :max="f.max" required />
        <span v-if="f.description" class="muted small">{{ f.description }}</span>
      </label>
    </template>

    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <ul v-if="issues.length" class="issues">
      <li v-for="(issue, i) in issues" :key="i" class="notice" :class="issue.severity === 'error' ? 'error' : 'warning'">{{ issue.message }}</li>
    </ul>
    <div class="row">
      <button type="button" class="grow" @click="emit('cancel')">取消</button>
      <button type="submit" class="primary grow" :disabled="busy">接上</button>
    </div>
  </form>
</template>
