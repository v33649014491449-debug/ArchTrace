import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        wallet: resolve(import.meta.dirname, 'index.html'),
        solana: resolve(import.meta.dirname, 'solana.html'),
      },
    },
  },
});
