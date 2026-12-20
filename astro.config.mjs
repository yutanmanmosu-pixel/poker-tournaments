// @ts-check
import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import tailwindcss from '@tailwindcss/vite';

// E2E テストでは OUT_DIR=dist-e2e と POKER_DATA_DIR=tests/fixtures/data を渡し、架空のデータでビルドする
export default defineConfig({
  output: 'static',
  outDir: process.env.OUT_DIR || './dist',
  build: { format: 'file' },
  trailingSlash: 'never',
  integrations: [preact()],
  vite: { plugins: [tailwindcss()] },
  devToolbar: { enabled: false },
});
