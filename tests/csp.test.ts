import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const conf = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const parse = (csp: string) => Object.fromEntries(csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; })) as Record<string, string[]>;

describe('Tauri CSP (F16)', () => {
  const csp = conf.app.security.csp as string;
  const d = parse(csp);
  it('is set and defaults to self', () => {
    expect(typeof csp).toBe('string');
    expect(d['default-src']).toEqual(["'self'"]);
  });
  it('allows no remote origins, eval or wildcards in the production policy', () => {
    expect(csp).not.toMatch(/https?:\/\/(?!ipc\.localhost)/);
    expect(csp).not.toMatch(/(?<!wasm-)unsafe-eval|\*/);
    expect(d['script-src']).not.toContain("'unsafe-inline'");
    expect(d['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(d['object-src']).toEqual(["'none'"]);
  });
  it('only lets the webview talk to itself and the Tauri IPC (the Miniserver goes through Rust)', () => {
    // blob: and data: only: three's ImageBitmapLoader fetches the embedded GLB textures from blob: URLs in WKWebView (R2-22)
    expect(d['connect-src']).toEqual(["'self'", 'ipc:', 'http://ipc.localhost', 'blob:', 'data:']);
  });
  it('the dev policy is the only one that may use inline scripts', () => {
    expect(parse(conf.app.security.devCsp)['script-src']).toContain("'unsafe-inline'");
  });
});
