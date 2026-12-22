import type { HttpResult, LoxSocket, SocketHandlers, Target, Transport } from '@bramasole/core/loxone/transport';

/** Talks to tools/dev-bridge through the vite proxy (same origin: /bridge). */
export class BrowserTransport implements Transport {
  readonly name = 'browser-bridge';
  constructor(private readonly base: string = typeof location !== 'undefined' ? location.origin : 'http://localhost:5173') {}

  private qs(t: Target): string {
    return `host=${encodeURIComponent(t.host)}&port=${t.port}&tls=${t.tls ? 1 : 0}`;
  }

  async http(target: Target, path: string, timeoutMs = 10_000): Promise<HttpResult> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(`${this.base}/bridge/http?${this.qs(target)}&path=${encodeURIComponent(path)}`, { signal: ctl.signal });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error ?? `bridge error ${r.status}`);
      return j as HttpResult;
    } finally { clearTimeout(timer); }
  }

  openSocket(target: Target, h: SocketHandlers): LoxSocket {
    const url = `${this.base.replace(/^http/, 'ws')}/bridge/ws?${this.qs(target)}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => h.onOpen();
    ws.onmessage = (e) => h.onMessage(e.data as string | ArrayBuffer);
    ws.onclose = (e) => h.onClose(e.code, e.reason);
    ws.onerror = () => h.onError(new Error('WebSocket error (is the dev bridge running?)'));
    return { send: (d) => ws.send(d), close: (c, r) => ws.close(c ?? 1000, r) };
  }
}
