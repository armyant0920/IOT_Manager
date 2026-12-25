<script setup lang="ts">
import type { DeviceView } from '@iot/core';

defineProps<{ device: DeviceView }>();
</script>

<template>
  <span class="row" style="gap: 0.4rem">
    <span v-if="device.runtime === 'virtual'" class="pill sim">虛擬板</span>
    <span v-else class="pill">實體板</span>
    <span v-if="device.online" class="pill ok"><span class="dot" aria-hidden="true"></span>在線</span>
    <span v-else class="pill off"><span class="dot" aria-hidden="true"></span>離線</span>
  </span>
</template>
