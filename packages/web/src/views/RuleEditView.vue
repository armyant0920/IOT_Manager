<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { describeRule, validateRule } from '@iot/core';
import { messageOf } from '../api';
import TestFields from '../components/TestFields.vue';
import { DAY_LABELS, emptyAction, emptyForm, emptyTest, formFromRule, hasCommands, hasEvents, hasState, ruleFromForm, targets, type ActionForm, type TestForm } from '../ruleForm';
import { ruleById, saveRule, state } from '../store';

const props = defineProps<{ id?: string }>();
const router = useRouter();
const existing = props.id ? ruleById(props.id) : undefined;
const form = reactive(existing ? formFromRule(existing) : emptyForm());
const error = ref('');
const busy = ref(false);
const submitted = ref(false);

const stateTargets = computed(() => targets(state.devices, hasState));
const commandTargets = computed(() => targets(state.devices, hasCommands));
const eventTargets = computed(() => targets(state.devices, hasEvents));
const eventNames = computed(() => Object.entries(eventTargets.value.find((t) => t.value === form.event.target)?.def.events ?? {}));
const commandsOf = (action: ActionForm) => (action.kind === 'command' ? Object.entries(commandTargets.value.find((t) => t.value === action.target)?.def.commands ?? {}) : []);

const draft = computed(() => ruleFromForm(form, state.devices));
const check = computed(() => validateRule(draft.value, state.devices));
const preview = computed(() => (check.value.ok ? describeRule(check.value.rule, state.devices) : ''));

function pickEventTarget() {
  form.event.name = eventNames.value[0]?.[0] ?? '';
}
function pickCommandTarget(action: ActionForm) {
  if (action.kind === 'command') action.name = commandsOf(action)[0]?.[0] ?? '';
}
function move(index: number, by: number) {
  const next = index + by;
  if (next < 0 || next >= form.actions.length) return;
  const [item] = form.actions.splice(index, 1);
  form.actions.splice(next, 0, item!);
}

async function submit() {
  submitted.value = true;
  error.value = '';
  if (!check.value.ok) return;
  busy.value = true;
  try {
    await saveRule(props.id, draft.value);
    await router.push({ name: 'rules' });
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <RouterLink to="/rules" class="small">← 所有規則</RouterLink>

  <section v-if="id && !existing" class="card empty">
    <h2>找不到這條規則</h2>
    <p class="muted">它可能已經被刪除。</p>
  </section>

  <form v-else class="stack" novalidate @submit.prevent="submit">
    <h1>{{ id ? '編輯規則' : '新增規則' }}</h1>

    <label>
      名稱
      <input v-model="form.name" type="text" name="name" maxlength="60" placeholder="例如：土太乾就澆水" />
    </label>

    <fieldset>
      <legend>什麼時候</legend>
      <label>
        觸發方式
        <select v-model="form.triggerType" name="trigger-type">
          <option value="state">某個數值或狀態改變時</option>
          <option value="time">固定時間</option>
          <option value="event">元件發生事件時</option>
        </select>
      </label>

      <template v-if="form.triggerType === 'time'">
        <label>
          時間
          <input v-model="form.time.at" type="time" name="time-at" required />
        </label>
        <div>
          <span class="small">星期</span>
          <div class="days" role="group" aria-label="星期">
            <label v-for="(d, i) in DAY_LABELS" :key="i">
              <input v-model="form.time.days" type="checkbox" :value="i" :aria-label="`週${d}`" />{{ d }}
            </label>
          </div>
        </div>
        <p class="muted small">依伺服器的時區（{{ state.timeZone }}）。</p>
      </template>

      <template v-else-if="form.triggerType === 'state'">
        <TestFields v-model:test="form.state" :targets="stateTargets" prefix="trigger" change />
        <p class="muted small">只在「變成」符合的那一刻執行一次；一直符合不會重複執行。</p>
      </template>

      <template v-else>
        <label>
          哪個元件
          <select v-model="form.event.target" name="event-target" required @change="pickEventTarget">
            <option value="" disabled>請選擇</option>
            <option v-for="t in eventTargets" :key="t.value" :value="t.value">{{ t.label }}</option>
          </select>
        </label>
        <label v-if="eventNames.length > 1">
          事件
          <select v-model="form.event.name" name="event-name">
            <option v-for="[name, ev] in eventNames" :key="name" :value="name">{{ ev.title }}</option>
          </select>
        </label>
        <p v-if="eventTargets.length === 0" class="muted small">目前沒有會發出事件的元件（例如開關／按鈕）。</p>
      </template>
    </fieldset>

    <fieldset>
      <legend>而且（選填）</legend>
      <p v-if="form.conditions.length === 0" class="muted small">可以加上附加條件，例如「只在白天」或「溫度高於 30 度時」。</p>
      <div v-for="(c, i) in form.conditions" :key="i" class="stack item" :data-condition="i">
        <template v-if="c.kind === 'state'">
          <TestFields v-model:test="form.conditions[i] as TestForm" :targets="stateTargets" :prefix="`condition-${i}`" />
        </template>
        <div v-else class="row">
          <label class="grow">從 <input v-model="c.from" type="time" :name="`condition-${i}-from`" required /></label>
          <label class="grow">到 <input v-model="c.to" type="time" :name="`condition-${i}-to`" required /></label>
        </div>
        <button class="link" type="button" @click="form.conditions.splice(i, 1)">移除這個條件</button>
      </div>
      <div class="row">
        <button type="button" @click="form.conditions.push({ kind: 'state', ...emptyTest(), op: 'gt' })">＋ 數值條件</button>
        <button type="button" @click="form.conditions.push({ kind: 'time_between', from: '06:00', to: '20:00' })">＋ 時段條件</button>
      </div>
    </fieldset>

    <fieldset>
      <legend>就做這些事（依序）</legend>
      <div v-for="(a, i) in form.actions" :key="i" class="stack item" :data-action="i">
        <template v-if="a.kind === 'command'">
          <label>
            控制哪個元件
            <select v-model="a.target" :name="`action-${i}-target`" required @change="pickCommandTarget(a)">
              <option value="" disabled>請選擇</option>
              <option v-for="t in commandTargets" :key="t.value" :value="t.value">{{ t.label }}</option>
            </select>
          </label>
          <label v-if="commandsOf(a).length > 0">
            做什麼
            <select v-model="a.name" :name="`action-${i}-name`">
              <option v-for="[name, cmd] in commandsOf(a)" :key="name" :value="name">{{ cmd.title }}</option>
            </select>
          </label>
          <label v-if="a.name === 'set'">
            開或關
            <select v-model="a.on" :name="`action-${i}-on`">
              <option value="true">打開</option>
              <option value="false">關閉</option>
            </select>
          </label>
          <label v-if="a.name === 'beep'">
            響多久（毫秒）
            <input v-model.number="a.durationMs" type="number" :name="`action-${i}-duration`" min="10" max="10000" />
          </label>
        </template>
        <label v-else-if="a.kind === 'delay'">
          等待幾秒
          <input v-model.number="a.seconds" type="number" :name="`action-${i}-seconds`" min="1" max="3600" step="any" />
        </label>
        <label v-else>
          通知內容
          <input v-model="a.message" type="text" :name="`action-${i}-message`" maxlength="200" placeholder="例如：已經幫陽台澆水" />
        </label>
        <div class="row">
          <button class="link" type="button" :disabled="i === 0" :aria-label="`第 ${i + 1} 個動作往前移`" @click="move(i, -1)">↑ 往前</button>
          <button class="link" type="button" :disabled="i === form.actions.length - 1" :aria-label="`第 ${i + 1} 個動作往後移`" @click="move(i, 1)">↓ 往後</button>
          <span class="grow"></span>
          <button class="link" type="button" @click="form.actions.splice(i, 1)">移除</button>
        </div>
      </div>
      <div class="row">
        <button type="button" @click="form.actions.push(emptyAction('command'))">＋ 控制元件</button>
        <button type="button" @click="form.actions.push(emptyAction('delay'))">＋ 等待</button>
        <button type="button" @click="form.actions.push(emptyAction('notify'))">＋ 通知我</button>
      </div>
    </fieldset>

    <details>
      <summary>進階</summary>
      <div class="stack" style="margin-top: 0.6rem">
        <label>
          冷卻時間（秒）
          <input v-model.number="form.cooldownSec" type="number" name="cooldown" min="0" max="86400" />
          <span class="muted small">執行一次後，這段時間內不再執行。數值在門檻附近上下跳動時，可避免反覆動作。0 表示不限制。</span>
        </label>
        <label class="check">
          <input v-model="form.enabled" type="checkbox" name="enabled" />
          <span>啟用這條規則</span>
        </label>
      </div>
    </details>

    <section class="card" aria-labelledby="preview-title">
      <h2 id="preview-title">這條規則會這樣運作</h2>
      <p v-if="preview" data-testid="rule-preview">{{ preview }}</p>
      <p v-else-if="!submitted" class="muted">填完上面的欄位後，這裡會用一句話說明這條規則。</p>
      <ul v-else class="issues" aria-label="還需要修正的地方">
        <li v-for="(issue, i) in check.issues" :key="i" class="notice error">{{ issue }}</li>
      </ul>
    </section>

    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div class="row">
      <RouterLink class="btn grow" to="/rules">取消</RouterLink>
      <button class="primary grow" type="submit" :disabled="busy">儲存</button>
    </div>
  </form>
</template>

<style scoped>
.item { padding-bottom: 0.6rem; border-bottom: 1px dashed var(--line); }
summary { cursor: pointer; font-weight: 600; min-height: 2.2rem; }
a.btn { border: 1px solid var(--line); border-radius: 10px; min-height: 2.75rem; color: var(--text); background: var(--surface); }
</style>
