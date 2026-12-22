/**
 * Transport abstraction. The protocol client never touches WebSocket/fetch directly:
 *  - BrowserTransport  (src/lib/transports/browser.ts): talks to tools/dev-bridge (dev, Playwright)
 *  - TauriTransport    (src/lib/transports/tauri.ts):   Rust-side WebSocket/HTTP (no CORS, self-signed TLS ok)
 *  - NodeTransport     (packages/core/src/node/nodeTransport.ts): direct `ws` (bridge, e2e:real, integration tests)
 */
export interface Target {
  host: string;
  port: number;
  tls: boolean;
}

export interface HttpResult { status: number; body: string }

export interface SocketHandlers {
  onOpen(): void;
  /** string for text frames, ArrayBuffer/Uint8Array for binary frames */
  onMessage(data: string | ArrayBuffer | Uint8Array): void;
  onClose(code: number, reason: string): void;
  onError(error: Error): void;
}

export interface LoxSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface Transport {
  readonly name: string;
  /** Plain GET (used for getPublicKey, cfg/api, reachability). */
  http(target: Target, path: string, timeoutMs?: number): Promise<HttpResult>;
  /** Opens ws(s)://host:port/ws/rfc6455 with sub-protocol "remotecontrol". */
  openSocket(target: Target, handlers: SocketHandlers): LoxSocket;
}

export const WS_PATH = '/ws/rfc6455';
export const WS_PROTOCOL = 'remotecontrol';

export function targetUrl(t: Target, kind: 'http' | 'ws', path: string): string {
  const scheme = kind === 'ws' ? (t.tls ? 'wss' : 'ws') : t.tls ? 'https' : 'http';
  const defPort = t.tls ? 443 : 80;
  return `${scheme}://${t.host}${t.port === defPort ? '' : `:${t.port}`}${path}`;
}
