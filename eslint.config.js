import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import vue from 'eslint-plugin-vue';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'firmware/**', '**/coverage/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  {
    files: ['packages/web/**'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['packages/web/public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['e2e/**', 'playwright.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['packages/server/**', 'packages/mcp/**', 'scripts/**', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // 測試裡的 API 回應是動態 JSON，逐一定型別的成本高於好處。
    files: ['**/test/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    rules: {
      'vue/multi-word-component-names': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
    },
  },
);
