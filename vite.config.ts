import { defineConfig } from 'vitest/config';

// GitHub Pages はサブパス配信になるため、相対パスでビルドする
export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 2000,
    // ROOTFALL（直下）とスロット企画（slot-defenders/）の2ページをビルドする
    rollupOptions: {
      input: {
        main: 'index.html',
        slotDefenders: 'slot-defenders/index.html',
        hozuki: 'hozuki/index.html',
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts', 'slot-defenders/tests/**/*.test.ts', 'hozuki/tests/**/*.test.ts', 'conveyor/tests/**/*.test.js'],
    environment: 'node',
  },
});
