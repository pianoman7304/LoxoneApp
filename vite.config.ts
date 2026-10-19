import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const bridge = `http://127.0.0.1:${process.env.BRIDGE_PORT ?? 8787}`;
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    strictPort: true,
    host: host || false,
    proxy: { '/bridge': { target: bridge, ws: true, changeOrigin: true } },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  // the 3D scene chunk (three + react-three-fiber + drei) is ~1 MB raw / ~275 kB gzip and loaded only on /house (budget test in tests/bundle.test.ts)
  build: { target: 'es2022', chunkSizeWarningLimit: 1100 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 15000, hookTimeout: 120000 },
});
