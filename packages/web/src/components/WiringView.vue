<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  checkWire,
  describePin,
  getComponentDef,
  pinChoices,
  terminalsOf,
  validateDeviceConfig,
  type BoardPin,
  type ComponentConfig,
  type DeviceView,
  type PinDescription,
  type TerminalDef,
} from '@iot/core';
import { ApiFailure, messageOf } from '../api';
import { boardOf, saveComponents } from '../store';
import WiringDiagram from './WiringDiagram.vue';
import WiringGuide from './WiringGuide.vue';

export interface Draft {
  component: ComponentConfig;
  label: string;
}

const props = defineProps<{ device: DeviceView }>();
/** 尚未儲存的新元件（從「接上元件」表單帶過來，等使用者在圖上選腳位）。 */
const draft = defineModel<Draft | undefined>('draft');
const emit = defineEmits<{ add: [] }>();

const board = computed(() => boardOf(props.device));
const saved = computed(() => props.device.config.components);
const shown = computed(() => (draft.value ? [...saved.value, draft.value.component] : saved.value));
const labels = computed(() =>
  draft.value && draft.value.label !== '' ? { ...props.device.labels, [draft.value.component.id]: draft.value.label } : props.device.labels,
);
const nameOf = (id: string) => labels.value[id] ?? id;

const rewire = ref<{ componentId: string; terminalId: string }>();
const selected = ref<string>();
const pinInfo = ref<PinDescription>();
const notice = ref<{ kind: 'error' | 'info'; text: string }>();
const confirmPin = ref<{ pin: BoardPin; reason: string }>();
const renameText = ref('');
const busy = ref(false);

/** 目前正在替哪支接腳選腳位。新元件優先，其次是使用者點選要改接的接腳。 */
const picking = computed(() => {
  const target = draft.value
    ? { component: draft.value.component, terminalId: undefined as string | undefined }
    : rewire.value
      ? { component: saved.value.find((c) => c.id === rewire.value!.componentId), terminalId: rewire.value.terminalId }
      : undefined;
  const component = target?.component;
  const def = component ? getComponentDef(component.type) : undefined;
  if (!component || !def) return undefined;
  const signals = terminalsOf(def, component.options).filter((t) => t.kind === 'signal' && t.role !== undefined);
  const terminal = target.terminalId
    ? signals.find((t) => t.id === target.terminalId)
    : signals.find((t) => component.pins[t.role!] === undefined);
  return terminal ? { component, terminal, role: terminal.role! } : undefined;
});

const choices = computed(() => {
  const p = picking.value;
  if (!p || !board.value) return undefined;
  const others = saved.value.filter((c) => c.id !== p.component.id);
  const otherPins = Object.fromEntries(Object.entries(p.component.pins).filter(([role]) => role !== p.role));
  return pinChoices(board.value, others, { type: p.component.type, role: p.role, options: p.component.options, pins: otherPins }, labels.value);
});

const issues = computed(() => (board.value ? validateDeviceConfig(saved.value, board.value, props.device.labels).issues : []));

function clearPanels() {
  pinInfo.value = undefined;
  notice.value = undefined;
  confirmPin.value = undefined;
}

function cancelPick() {
  draft.value = undefined;
  rewire.value = undefined;
  clearPanels();
}

// 換到別台裝置時，丟掉進行中的操作。
watch(() => props.device.id, () => {
  cancelPick();
  selected.value = undefined;
});

async function save(components: ComponentConfig[], nextLabels?: Record<string, string>): Promise<boolean> {
  busy.value = true;
  try {
    await saveComponents(props.device.id, components, nextLabels);
    return true;
  } catch (err) {
    const detail = err instanceof ApiFailure && err.issues[0] ? err.issues[0].message : '';
    notice.value = { kind: 'error', text: `${messageOf(err)}${detail ? ` ${detail}` : ''}` };
    return false;
  } finally {
    busy.value = false;
  }
}

async function connect(gpio: number) {
  const p = picking.value;
  if (!p) return;
  clearPanels();
  const updated: ComponentConfig = { ...p.component, pins: { ...p.component.pins, [p.role]: gpio } };
  if (draft.value) {
    const def = getComponentDef(updated.type);
    const remaining = def ? terminalsOf(def, updated.options).some((t) => t.kind === 'signal' && updated.pins[t.role!] === undefined) : false;
    if (remaining) {
      // 還有別支訊號腳要選：先記在草稿裡，繼續選下一支。
      draft.value = { ...draft.value, component: updated };
      return;
    }
    if (await save([...saved.value, updated], labels.value)) {
      selected.value = updated.id;
      renameText.value = nameOf(updated.id);
      draft.value = undefined;
    }
  } else if (await save(saved.value.map((c) => (c.id === updated.id ? updated : c)))) {
    rewire.value = undefined;
  }
}

function onPin(pin: BoardPin) {
  if (!board.value) return;
  const p = picking.value;
  clearPanels();
  if (!p) {
    pinInfo.value = describePin(board.value, pin, saved.value);
    return;
  }
  // 先看腳的種類對不對（訊號線接到電源腳之類），再看這支訊號腳本身能不能用。
  const wrongKind = checkWire(p.terminal, pin);
  if (wrongKind !== undefined || pin.kind !== 'gpio') {
    notice.value = { kind: 'error', text: `標示「${pin.label}」的腳不能接這條線：${wrongKind ?? ''}` };
    return;
  }
  const choice = choices.value?.find((c) => c.gpio === pin.gpio);
  if (!choice || choice.status === 'error') {
    notice.value = { kind: 'error', text: `標示「${pin.label}」的腳不能用：${choice?.reason ?? ''}` };
  } else if (choice.status === 'warning') {
    confirmPin.value = { pin, reason: choice.reason ?? '' };
  } else {
    void connect(pin.gpio);
  }
}

function onTerminal(componentId: string, terminal: TerminalDef) {
  clearPanels();
  if (draft.value) return;
  if (terminal.kind !== 'signal') {
    notice.value = {
      kind: 'info',
      text: `「${nameOf(componentId)}」的 ${terminal.title} 是${terminal.kind === 'power' ? '電源' : '接地'}線，系統已自動安排到最近的合適腳位，不需要自己選。${terminal.note ?? ''}`,
    };
    return;
  }
  selected.value = componentId;
  renameText.value = nameOf(componentId);
  rewire.value = { componentId, terminalId: terminal.id };
}

function onComponent(componentId: string) {
  if (draft.value) return;
  clearPanels();
  rewire.value = undefined;
  selected.value = componentId;
  renameText.value = nameOf(componentId);
}

async function rename() {
  if (!selected.value) return;
  await save(saved.value, { ...props.device.labels, [selected.value]: renameText.value.trim() });
}

async function remove() {
  const id = selected.value;
  if (!id || !confirm(`要移除「${nameOf(id)}」嗎？`)) return;
  if (await save(saved.value.filter((c) => c.id !== id))) selected.value = undefined;
}

const selectedComponent = computed(() => saved.value.find((c) => c.id === selected.value));
</script>

<template>
  <section v-if="!board" class="card"><p class="muted">找不到這塊板子的定義。</p></section>
  <template v-else>
    <div v-if="picking" class="pickbar" role="status">
      <p class="grow">
        請在圖上點選板子的腳，接上「{{ nameOf(picking.component.id) }}」的 <strong>{{ picking.terminal.title }}</strong>。
        <span class="small">綠色可用、黃色要注意、變淡的不能用。</span>
      </p>
      <button type="button" @click="cancelPick">取消</button>
    </div>

    <section class="card diagram-card">
      <WiringDiagram
        :board="board" :components="shown" :labels="labels" :choices="choices" :selected-component="selected"
        :picking="picking ? { componentId: picking.component.id, terminalId: picking.terminal.id } : undefined"
        @pin="onPin" @terminal="onTerminal" @component="onComponent"
      />
      <p class="legend small muted" aria-label="線的顏色">
        <span><i style="background: #d62828"></i>5V</span>
        <span><i style="background: #e07b00"></i>3.3V</span>
        <span><i style="background: #5c6370"></i>GND</span>
        <span><i class="multi"></i>訊號</span>
      </p>
    </section>

    <p v-if="notice" class="notice" :class="notice.kind === 'error' ? 'error' : 'info'" :role="notice.kind === 'error' ? 'alert' : 'status'">{{ notice.text }}</p>

    <section v-if="confirmPin" class="card" role="alertdialog" aria-labelledby="confirm-pin-title">
      <h2 id="confirm-pin-title">標示「{{ confirmPin.pin.label }}」的腳可以用，但要注意</h2>
      <p class="notice warning">{{ confirmPin.reason }}</p>
      <div class="row">
        <button type="button" class="grow" @click="confirmPin = undefined">換一支腳</button>
        <button type="button" class="primary grow" :disabled="busy" @click="connect(confirmPin.pin.kind === 'gpio' ? confirmPin.pin.gpio : -1)">仍要使用</button>
      </div>
    </section>

    <section v-if="pinInfo" class="card" aria-labelledby="pin-info-title" data-testid="pin-info">
      <div class="row">
        <h2 id="pin-info-title" class="grow">{{ pinInfo.title }}</h2>
        <button class="link" type="button" @click="pinInfo = undefined">關閉</button>
      </div>
      <p class="muted small">{{ pinInfo.position }}</p>
      <ul class="plain">
        <li v-for="(line, i) in pinInfo.lines" :key="i">{{ line }}</li>
      </ul>
      <p v-for="(w, i) in pinInfo.warnings" :key="i" class="notice warning">{{ w }}</p>
      <p v-if="pinInfo.usedBy.length" class="small">目前接著：{{ pinInfo.usedBy.map(nameOf).join('、') }}</p>
      <p v-else class="small muted">目前沒有接任何元件。</p>
    </section>

    <section v-if="selectedComponent && !picking" class="card" aria-labelledby="selected-title" data-testid="selected-component">
      <div class="row">
        <h2 id="selected-title" class="grow">{{ nameOf(selectedComponent.id) }}</h2>
        <button class="link" type="button" @click="selected = undefined">關閉</button>
      </div>
      <p class="muted small">{{ getComponentDef(selectedComponent.type)?.title }} · 代號 {{ selectedComponent.id }}</p>
      <form class="row" @submit.prevent="rename">
        <label class="grow">
          名稱
          <input v-model="renameText" type="text" name="rename" maxlength="40" />
        </label>
        <button type="submit" :disabled="busy" style="align-self: end">儲存名稱</button>
      </form>
      <p class="small muted">要改接到別支腳：點圖上這個元件的訊號接腳，再點板子上的新腳位。</p>
      <button class="danger" type="button" :disabled="busy" @click="remove">移除這個元件</button>
    </section>

    <ul v-if="issues.length && !picking" class="issues" aria-label="接線提醒">
      <li v-for="(issue, i) in issues" :key="i" class="notice" :class="issue.severity === 'error' ? 'error' : 'warning'">{{ issue.message }}</li>
    </ul>

    <div v-if="!picking" class="row">
      <button class="primary" type="button" @click="emit('add')">＋ 接上元件</button>
      <span class="small muted grow">點板子上任何一支腳可以看它的說明。</span>
    </div>

    <WiringGuide v-if="saved.length > 0 && !picking" :board="board" :components="saved" :labels="device.labels" />

    <section v-if="board.wokwi && saved.length > 0 && !picking" class="card" aria-labelledby="wokwi-title">
      <h2 id="wokwi-title">進階：用真正的韌體模擬</h2>
      <p class="muted small">
        上面的虛擬板模擬的是「照設定運作的行為」。想連韌體本身一起驗證，可以把這份接線下載成 Wokwi 的模擬檔，
        到 wokwi.com 建立 ESP32 專案後貼上。一般使用不需要這一步。
      </p>
      <a class="btn" :href="`/api/devices/${device.id}/wokwi`" download="diagram.json">下載 Wokwi 模擬檔</a>
    </section>
  </template>
</template>

<style scoped>
.pickbar {
  position: sticky; top: 3.2rem; z-index: 3; display: flex; align-items: center; gap: 0.75rem;
  padding: 0.6rem 0.8rem; border-radius: 10px; background: var(--accent); color: var(--accent-text);
}
.pickbar button { background: transparent; color: inherit; border-color: currentColor; flex: none; }
.diagram-card { padding: 0.5rem; }
.legend { display: flex; gap: 0.9rem; justify-content: center; flex-wrap: wrap; }
.legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
.legend i { width: 1.1rem; height: 0.25rem; border-radius: 2px; display: inline-block; }
.legend i.multi { background: linear-gradient(90deg, #1f6feb 0 33%, #1a8a4a 33% 66%, #7a4fd0 66%); }
ul.plain { margin: 0; padding-left: 1.3rem; display: grid; gap: 0.3rem; font-size: 0.92rem; }
.notice.info { background: color-mix(in srgb, var(--accent) 12%, transparent); }
</style>
