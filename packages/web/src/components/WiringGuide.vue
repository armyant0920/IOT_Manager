<script setup lang="ts">
import { computed } from 'vue';
import { wiringGuide, type BoardDef, type ComponentConfig } from '@iot/core';

const props = defineProps<{ board: BoardDef; components: ComponentConfig[]; labels: Record<string, string> }>();
const guide = computed(() => wiringGuide(props.board, props.components, props.labels));
</script>

<template>
  <section class="card" aria-labelledby="guide-title">
    <h2 id="guide-title">照著做的接線步驟</h2>
    <p class="muted small">要把這份設定搬到實體板子時，照下面一步一步接即可。</p>
    <ul class="plain">
      <li v-for="(line, i) in guide.before" :key="i">{{ line }}</li>
    </ul>
    <div v-for="c in guide.components" :key="c.componentId" class="stack" style="gap: 0.4rem" :data-guide="c.componentId">
      <h3>{{ c.title }}</h3>
      <ol>
        <li v-for="(step, i) in c.steps" :key="i">{{ step }}</li>
      </ol>
      <p v-for="(caution, i) in c.cautions" :key="i" class="notice warning">{{ caution }}</p>
    </div>
    <ul class="plain">
      <li v-for="(line, i) in guide.after" :key="i">{{ line }}</li>
    </ul>
  </section>
</template>

<style scoped>
h3 { font-size: 0.95rem; margin: 0.4rem 0 0; }
ol, ul.plain { margin: 0; padding-left: 1.3rem; display: grid; gap: 0.35rem; font-size: 0.92rem; }
</style>
