import { defineConfig, devices } from '@playwright/test';

const MOCK_PORT = 7791;
const BRIDGE_PORT = 8791;
const VITE_PORT = 5191;

// E2E always runs against the mock Miniserver, never against a real one:
// BRIDGE_MOCK_ONLY=1 makes the bridge ignore LOX_HOST / .env.local.
const env = { MOCK_PORT: String(MOCK_PORT), BRIDGE_PORT: String(BRIDGE_PORT), VITE_PORT: String(VITE_PORT), BRIDGE_MOCK_ONLY: '1', LOX_READONLY: '0' };

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${VITE_PORT}`, trace: 'retain-on-failure', colorScheme: 'light', reducedMotion: 'reduce' },
  projects: [
    { name: 'desktop', testIgnore: [/screenshots\.spec\.ts/, /house3d\.spec\.ts/], use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'phone', testIgnore: [/screenshots\.spec\.ts/, /house3d\.spec\.ts/], use: { ...devices['Desktop Chrome'], viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    // WebGL through SwiftShader (software). Separate project so a GPU-less CI can skip it: `npm run e2e:3d`.
    {
      name: 'house3d', testMatch: /house3d\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] } },
    },
    { name: 'shots', testMatch: /screenshots\.spec\.ts/, use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] } } },
  ],
  webServer: [
    { command: 'npx tsx tools/mock-miniserver/main.ts', port: MOCK_PORT, env, reuseExistingServer: !process.env.CI, timeout: 60_000 },
    { command: 'npx tsx tools/dev-bridge/main.ts', port: BRIDGE_PORT, env, reuseExistingServer: !process.env.CI, timeout: 60_000 },
    { command: 'npx vite --host 127.0.0.1', url: `http://127.0.0.1:${VITE_PORT}`, env, reuseExistingServer: !process.env.CI, timeout: 90_000 },
  ],
});
