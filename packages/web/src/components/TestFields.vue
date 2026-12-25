<script setup lang="ts">
// 「某個元件的某個數值 比較 某個值」的三個欄位；觸發條件與附加條件共用。
import { computed } from 'vue';
import { OP_LABELS, fieldsOf, resetTest, type Target, type TestForm } from '../ruleForm';

const props = defineProps<{ targets: Target[]; prefix: string; change?: boolean }>();
// 上層傳入的是表單裡的一個物件，這個元件直接編輯它的欄位。
const test = defineModel<TestForm>('test', { required: true });
const fields = computed(() => fieldsOf(props.targets, test.value.target));
const field = computed(() => fields.value.find((f) => f.field === test.value.field));
const NUMBER_OPS = ['lt', 'lte', 'gt', 'gte'] as const;
</script>

<template>
  <label>
    哪個元件
    <select v-model="test.target" :name="`${prefix}-target`" required @change="resetTest(test, targets)">
      <option value="" disabled>請選擇</option>
      <option v-for="t in targets" :key="t.value" :value="t.value">{{ t.label }}</option>
    </select>
  </label>
  <template v-if="field">
    <label v-if="fields.length > 1">
      哪個數值
      <select v-model="test.field" :name="`${prefix}-field`" @change="test.value = ''">
        <option v-for="f in fields" :key="f.field" :value="f.field">{{ f.title }}</option>
      </select>
    </label>
    <label v-if="field.kind === 'boolean'">
      {{ change ? '變成' : '是' }}
      <select v-model="test.value" :name="`${prefix}-value`">
        <option value="true">開</option>
        <option value="false">關</option>
      </select>
    </label>
    <div v-else class="row">
      <label class="grow">
        {{ change ? '變得' : '' }}
        <select v-model="test.op" :name="`${prefix}-op`">
          <option v-for="op in NUMBER_OPS" :key="op" :value="op">{{ OP_LABELS[op] }}</option>
        </select>
      </label>
      <label class="grow">
        數值{{ field.min !== undefined && field.max !== undefined ? `（${field.min}–${field.max}）` : '' }}
        <input v-model="test.value" type="number" :name="`${prefix}-value`" step="any" :min="field.min" :max="field.max" required />
      </label>
    </div>
  </template>
</template>
