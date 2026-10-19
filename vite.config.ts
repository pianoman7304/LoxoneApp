import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const bridge = `http://127.0.0.1:${process.env.BRIDGE_PORT ?? 8787}`;
// LAN testing from a phone (npm run dev:lan): Web Crypto needs a secure context, so serve HTTPS with the self-signed cert in .certs/
const lan = process.env.DEV_LAN === '1';
const host = lan ? '0.0.0.0' : process.env.TAURI_DEV_HOST;
const https = lan ? { cert: readFileSync('.certs/dev-cert.pem'), key: readFileSync('.certs/dev-key.pem') } : undefined;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: Number(process.env.VITE_PORT ?? 5173),
    strictPort: true,
    host: host || false,
    https,
    proxy: { '/bridge': { target: bridge, ws: true, changeOrigin: true } },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  // the 3D scene chunk (three + react-three-fiber + drei) is ~1 MB raw / ~275 kB gzip and loaded only on /house (budget test in tests/bundle.test.ts)
  build: { target: 'es2022', chunkSizeWarningLimit: 1100 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 15000, hookTimeout: 120000 },
});
