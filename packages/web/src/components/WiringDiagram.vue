<script setup lang="ts">
import { computed } from 'vue';
import type { BoardDef, BoardPin, ComponentConfig, PinChoice, TerminalDef } from '@iot/core';
import { WIRE_COLORS, layoutDiagram } from '../diagram';

const props = defineProps<{
  board: BoardDef;
  components: ComponentConfig[];
  labels: Record<string, string>;
  /** 正在替哪個元件的哪支接腳選腳位；沒有則為 undefined。 */
  picking?: { componentId: string; terminalId: string } | undefined;
  /** 選腳位時，每支訊號腳能不能用。 */
  choices?: PinChoice[] | undefined;
  selectedComponent?: string | undefined;
}>();

const emit = defineEmits<{
  pin: [pin: BoardPin];
  terminal: [componentId: string, terminal: TerminalDef];
  component: [componentId: string];
}>();

const layout = computed(() => layoutDiagram(props.board, props.components));
const choiceOf = (pin: BoardPin) => (pin.kind === 'gpio' ? props.choices?.find((c) => c.gpio === pin.gpio) : undefined);

function pinClass(pin: BoardPin): string {
  if (!props.picking) return `pin kind-${pin.kind}`;
  const choice = choiceOf(pin);
  return `pin kind-${pin.kind} pick-${choice?.status ?? 'na'}`;
}

function pinLabel(pin: BoardPin): string {
  const base = `板子的腳 ${pin.label}`;
  const choice = choiceOf(pin);
  if (!props.picking) return base;
  return `${base}（${choice ? { ok: '可用', warning: '要注意', error: '不能用' }[choice.status] : '不是訊號腳'}）`;
}

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const nameOf = (id: string) => props.labels[id] ?? id;
</script>

<template>
  <svg
    class="diagram" :viewBox="`0 0 ${layout.width} ${layout.height}`" role="group" aria-label="接線圖"
    :class="{ picking: picking !== undefined }"
  >
    <!-- 板子 -->
    <rect class="usb" :x="layout.board.usb.x" :y="layout.board.usb.y" :width="layout.board.usb.w" :height="layout.board.usb.h" rx="3" />
    <rect class="board" :x="layout.board.x" :y="layout.board.y" :width="layout.board.w" :height="layout.board.h" rx="8" />
    <text class="usb-label" :x="layout.board.x + layout.board.w / 2" :y="layout.board.usb.y + (board.usbAt === 'top' ? -4 : layout.board.usb.h + 11)" text-anchor="middle">USB</text>

    <!-- 線（畫在腳位與元件下層，才不會擋住點擊） -->
    <path
      v-for="w in layout.wires" :key="`${w.componentId}/${w.terminalId}`" class="wire" :d="w.path" :stroke="w.color"
      :data-wire="`${w.componentId}/${w.terminalId}`" :class="{ dim: selectedComponent !== undefined && selectedComponent !== w.componentId }"
    />

    <!-- 腳位 -->
    <g
      v-for="p in layout.pins" :key="`${p.pin.side}/${p.pin.index}`" :class="pinClass(p.pin)" role="button" tabindex="0"
      :aria-label="pinLabel(p.pin)" :data-pin="p.pin.label" :data-side="p.pin.side" :data-index="p.pin.index"
      @click="emit('pin', p.pin)" @keydown.enter.prevent="emit('pin', p.pin)" @keydown.space.prevent="emit('pin', p.pin)"
    >
      <rect class="hit" :x="p.hit.x" :y="p.hit.y" :width="p.hit.w" :height="p.hit.h" />
      <rect class="pad" :x="p.x - 6" :y="p.y - 6" width="12" height="12" rx="2" />
      <text class="pin-label" :x="p.labelX" :y="p.y + 4" :text-anchor="p.anchor">{{ p.pin.label }}</text>
    </g>

    <!-- 元件 -->
    <g v-for="c in layout.components" :key="c.id" class="component" :data-diagram-component="c.id" :class="{ selected: selectedComponent === c.id }">
      <rect class="box" :x="c.x" :y="c.y" :width="c.w" :height="c.h" rx="8" :stroke="c.color" />
      <!-- 可點的是標題區；下方每一列是各自的接腳。 -->
      <g role="button" tabindex="0" :aria-label="`元件 ${nameOf(c.id)}`" @click="emit('component', c.id)" @keydown.enter.prevent="emit('component', c.id)">
        <rect class="hit" :x="c.x" :y="c.y" :width="c.w" height="36" />
        <text class="name" :x="c.x + 8" :y="c.y + 16">{{ short(nameOf(c.id), 7) }}</text>
        <text class="type" :x="c.x + 8" :y="c.y + 29">{{ short(c.title, 9) }}</text>
      </g>
      <g
        v-for="t in c.terminals" :key="t.terminal.id" class="terminal"
        :class="[`t-${t.terminal.kind}`, { open: !t.connected, active: picking?.componentId === c.id && picking.terminalId === t.terminal.id }]"
        :role="t.terminal.kind === 'signal' ? 'button' : undefined" :tabindex="t.terminal.kind === 'signal' ? 0 : undefined"
        :aria-label="t.terminal.kind === 'signal' ? `${nameOf(c.id)} 的 ${t.terminal.title} 接腳` : undefined"
        :data-terminal="`${c.id}/${t.terminal.id}`"
        @click="emit('terminal', c.id, t.terminal)" @keydown.enter.prevent="emit('terminal', c.id, t.terminal)"
      >
        <rect class="hit" :x="c.x" :y="t.y - 9" :width="c.w" height="18" />
        <circle
          :cx="t.x" :cy="t.y" r="5"
          :fill="t.terminal.kind === 'signal' ? c.color : t.terminal.kind === 'ground' ? WIRE_COLORS.ground : WIRE_COLORS[t.terminal.accepts?.[0] ?? 'power_5v']"
        />
        <text :x="c.side === 'left' ? t.x - 10 : t.x + 10" :y="t.y + 4" :text-anchor="c.side === 'left' ? 'end' : 'start'">{{ t.terminal.title }}</text>
      </g>
    </g>
  </svg>
</template>

<style scoped>
.diagram { width: 100%; max-width: 34rem; height: auto; display: block; margin: 0 auto; touch-action: manipulation; user-select: none; }
.board { fill: #1d5c3a; stroke: #12402a; stroke-width: 1.5; }
.usb { fill: #9aa1ae; }
.usb-label { font-size: 9px; fill: var(--muted); }
.wire { fill: none; stroke-width: 2.5; stroke-linecap: round; opacity: 0.9; pointer-events: none; }
.wire.dim { opacity: 0.2; }
.hit { fill: transparent; }
.pin { cursor: pointer; }
.pin:focus-visible .pad, .terminal:focus-visible circle { outline: 2px solid var(--accent); }
.pad { fill: #d9c98a; stroke: #7d7140; stroke-width: 1; }
.pin-label { font-size: 10px; fill: #f2f5f1; font-weight: 600; font-variant-numeric: tabular-nums; }
.kind-power_5v .pad { fill: #d62828; stroke: #8f1a1a; }
.kind-power_3v3 .pad { fill: #e07b00; stroke: #9a5500; }
.kind-ground .pad { fill: #2b2f36; stroke: #000; }
.kind-reset .pad { fill: #9aa1ae; stroke: #646b78; }

/* 選腳位模式：可用的腳亮起來，不能用的變淡。 */
.picking .pin .pin-label { opacity: 0.45; }
.picking .pick-ok .pad { fill: #3ddc84; stroke: #0e7a3f; stroke-width: 2; }
.picking .pick-warning .pad { fill: #ffc94a; stroke: #a66a00; stroke-width: 2; }
.picking .pick-ok .pin-label, .picking .pick-warning .pin-label { opacity: 1; }
.picking .pick-error .pad, .picking .pick-na .pad { opacity: 0.35; }

.box { fill: var(--surface); stroke-width: 2; pointer-events: none; }
.component.selected .box { stroke-width: 3.5; }
.component [role='button'] { cursor: pointer; }
.name { font-size: 12px; font-weight: 700; fill: var(--text); }
.type { font-size: 9.5px; fill: var(--muted); }
.terminal text { font-size: 10px; fill: var(--text); }
.terminal.t-signal { cursor: pointer; }
.terminal.open circle { fill: var(--surface); stroke: var(--danger); stroke-width: 2; stroke-dasharray: 3 2; }
.terminal.open text { fill: var(--danger); font-weight: 700; }
.terminal.active circle { stroke: var(--accent); stroke-width: 3; }
</style>
