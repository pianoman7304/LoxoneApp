import { Channel, invoke } from '@tauri-apps/api/core';
import type { HttpResult, LoxSocket, SocketHandlers, Target, Transport } from '@bramasole/core/loxone/transport';
import { WS_PATH, WS_PROTOCOL, targetUrl } from '@bramasole/core/loxone/transport';

type WsEvent =
  | { type: 'open' }
  | { type: 'text'; data: string }
  | { type: 'binary'; data: string } // base64
  | { type: 'close'; code: number; reason: string }
  | { type: 'error'; message: string };

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Rust-side WebSocket/HTTP (src-tauri/src/lox.rs): no CORS, no mixed-content rules, and
 * self-signed Miniserver certificates are accepted (LAN devices cannot have a public CA cert).
 */
export class TauriTransport implements Transport {
  readonly name = 'tauri-rust';

  async http(target: Target, path: string, timeoutMs = 10_000): Promise<HttpResult> {
    return invoke<HttpResult>('lox_http_get', { url: targetUrl(target, 'http', path), timeoutMs, acceptInvalidCerts: true });
  }

  openSocket(target: Target, h: SocketHandlers): LoxSocket {
    let id: number | null = null;
    let closed = false;
    const pendingSends: string[] = [];
    const channel = new Channel<WsEvent>();
    channel.onmessage = (e) => {
      switch (e.type) {
        case 'open': h.onOpen(); break;
        case 'text': h.onMessage(e.data); break;
        case 'binary': h.onMessage(b64ToBytes(e.data)); break;
        case 'close': if (!closed) { closed = true; h.onClose(e.code, e.reason); } break;
        case 'error': h.onError(new Error(e.message)); break;
      }
    };
    /** The Rust side reports a dead socket by failing lox_ws_send ("no such connection"): treat it as a close. */
    const dead = (reason: string) => { if (closed) return; closed = true; pendingSends.length = 0; h.onError(new Error(reason)); h.onClose(1006, reason); };
    invoke<number>('lox_ws_connect', { url: targetUrl(target, 'ws', WS_PATH), protocol: WS_PROTOCOL, acceptInvalidCerts: true, onEvent: channel })
      .then((n) => {
        id = n;
        for (const s of pendingSends.splice(0)) invoke('lox_ws_send', { id, text: s }).catch((e) => dead(String(e)));
        if (closed) void invoke('lox_ws_close', { id, code: 1000, reason: '' }).catch(() => undefined);
      })
      .catch((e) => dead(String(e)));
    return {
      send: (s) => {
        if (closed) throw new Error('Socket closed');
        if (id === null) pendingSends.push(s);
        else invoke('lox_ws_send', { id, text: s }).catch((e) => dead(String(e)));
      },
      close: (code, reason) => { if (closed) return; closed = true; if (id !== null) void invoke('lox_ws_close', { id, code: code ?? 1000, reason: reason ?? '' }).catch(() => undefined); },
    };
  }
}
