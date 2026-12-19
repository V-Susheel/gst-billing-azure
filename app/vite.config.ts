/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * The invoice maths, validation and file layouts live in api/src/lib and are shared with
 * the API (one source of truth). '@shared' points there; their bare imports (zod, exceljs)
 * resolve to this app's node_modules, so the api folder needs no npm install to build the page.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@shared', replacement: here('../api/src/lib') },
      { find: /^zod$/, replacement: here('./node_modules/zod/index.js') },
      { find: /^exceljs$/, replacement: here('./node_modules/exceljs/dist/exceljs.min.js') },
    ],
  },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
  build: { sourcemap: false, chunkSizeWarningLimit: 2000 /* the Excel+PDF chunk, loaded only for demo downloads */ },
  test: { environment: 'jsdom' },
});
