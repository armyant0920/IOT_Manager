import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  target: 'node22',
  clean: true,
  sourcemap: true,
  // @iot/core 以 TypeScript 原始碼形式提供，需一起打包進來。
  noExternal: ['@iot/core'],
});
