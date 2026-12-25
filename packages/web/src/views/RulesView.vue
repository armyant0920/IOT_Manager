<script setup lang="ts">
import { ref } from 'vue';
import { describeRule, validateRule, type RuleView } from '@iot/core';
import { messageOf } from '../api';
import { deleteRule, runRule, saveRule, state } from '../store';

const error = ref('');
const message = ref('');
const busy = ref<string>();

const describe = (rule: RuleView) => describeRule(rule, state.devices);
/** 規則提到的裝置或元件後來被改掉時，列表上直接提醒。 */
const problems = (rule: RuleView) => {
  const result = validateRule(rule, state.devices);
  return result.ok ? [] : result.issues;
};
const REASON = { time: '定時', state: '狀態變化', event: '事件', manual: '手動' } as const;
const STATUS = { ok: '成功', failed: '失敗', skipped: '略過' } as const;
const timeOf = (ms: number) => new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const definitionOf = ({ name, enabled, trigger, conditions, actions, cooldownSec }: RuleView) => ({ name, enabled, trigger, conditions, actions, cooldownSec });

async function act(rule: RuleView, fn: () => Promise<void>) {
  error.value = '';
  message.value = '';
  busy.value = rule.id;
  try {
    await fn();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = undefined;
  }
}

const toggle = (rule: RuleView) => act(rule, async () => void (await saveRule(rule.id, { ...definitionOf(rule), enabled: !rule.enabled })));
const run = (rule: RuleView) =>
  act(rule, async () => {
    const result = await runRule(rule.id);
    rule.lastRun = result;
    message.value = result.status === 'ok' ? `「${rule.name}」已執行完成。` : `「${rule.name}」執行失敗：${result.detail}`;
  });
const remove = (rule: RuleView) =>
  act(rule, async () => {
    if (confirm(`要刪除規則「${rule.name}」嗎？`)) await deleteRule(rule.id);
  });
</script>

<template>
  <h1>自動化規則</h1>
  <p v-if="error" class="notice error" role="alert">{{ error }}</p>
  <p v-if="message" class="notice info" role="status">{{ message }}</p>

  <section v-if="state.rules.length === 0" class="card empty">
    <h2>還沒有任何規則</h2>
    <p class="muted">規則讓裝置自己動起來，例如「土太乾就澆水 10 秒」「每天晚上 7 點開燈」。可以先用虛擬板試，確定沒問題再用在實體板。</p>
    <RouterLink class="btn primary-link" to="/rules/new">新增第一條規則</RouterLink>
  </section>

  <div v-else class="stack">
    <article v-for="rule in state.rules" :key="rule.id" class="card" :data-rule="rule.name">
      <div class="row">
        <h2 class="grow">{{ rule.name }}</h2>
        <button
          class="toggle" type="button" role="switch" :aria-checked="rule.enabled" :aria-label="`啟用 ${rule.name}`"
          :disabled="busy === rule.id" @click="toggle(rule)"
        ></button>
      </div>
      <p data-testid="rule-description">{{ describe(rule) }}</p>
      <p v-for="(p, i) in problems(rule)" :key="i" class="notice warning">這條規則現在無法執行：{{ p }}</p>
      <p class="muted small" data-testid="rule-last-run">
        <template v-if="rule.lastRun">
          上次執行：{{ timeOf(rule.lastRun.startedAt) }}（{{ REASON[rule.lastRun.reason] }}）{{ STATUS[rule.lastRun.status] }}{{ rule.lastRun.detail ? `——${rule.lastRun.detail}` : '' }}
        </template>
        <template v-else>還沒有執行過。</template>
        <template v-if="rule.cooldownSec > 0"> · 冷卻 {{ rule.cooldownSec }} 秒</template>
      </p>
      <div class="row">
        <RouterLink class="btn" :to="{ name: 'rule-edit', params: { id: rule.id } }">編輯</RouterLink>
        <button type="button" :disabled="busy === rule.id" @click="run(rule)">立即執行一次</button>
        <span class="grow"></span>
        <button class="link" type="button" :aria-label="`刪除 ${rule.name}`" @click="remove(rule)">刪除</button>
      </div>
    </article>
  </div>

  <RouterLink v-if="state.rules.length > 0" class="btn primary-link fab" to="/rules/new">＋ 新增規則</RouterLink>
</template>

<style scoped>
a.btn { border: 1px solid var(--line); border-radius: 10px; min-height: 2.75rem; padding: 0.5rem 1rem; color: var(--text); background: var(--surface); }
a.primary-link { background: var(--accent); color: var(--accent-text); border-color: var(--accent); font-weight: 600; }
a.fab { border-radius: 999px; }
</style>
