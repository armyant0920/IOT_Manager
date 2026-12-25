import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  // esp-web-install-button 是 ESP Web Tools 提供的網頁元件，不是 Vue 元件。
  plugins: [vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('esp-web-') } } })],
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: {
    environment: 'happy-dom',
  },
});
