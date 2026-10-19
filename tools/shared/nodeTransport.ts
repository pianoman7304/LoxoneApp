import http from 'node:http';
import https from 'node:https';
import WebSocket from 'ws';
import { type HttpResult, type LoxSocket, type SocketHandlers, type Target, type Transport, WS_PATH, WS_PROTOCOL, targetUrl } from '../../src/lib/loxone/transport';

/** Direct Node transport (accepts self-signed certificates: Miniservers on a LAN use them). */
export class NodeTransport implements Transport {
  readonly name = 'node';

  http(target: Target, path: string, timeoutMs = 10_000): Promise<HttpResult> {
    return new Promise((resolve, reject) => {
      const lib = target.tls ? https : http;
      const req = lib.get(targetUrl(target, 'http', path), { rejectUnauthorized: false, timeout: timeoutMs }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error('HTTP timeout')));
      req.on('error', reject);
    });
  }

  openSocket(target: Target, h: SocketHandlers): LoxSocket {
    const ws = new WebSocket(targetUrl(target, 'ws', WS_PATH), WS_PROTOCOL, { rejectUnauthorized: false, handshakeTimeout: 10_000 });
    ws.binaryType = 'arraybuffer';
    ws.on('open', () => h.onOpen());
    ws.on('message', (data, isBinary) => {
      if (isBinary) h.onMessage(data instanceof ArrayBuffer ? data : new Uint8Array(data as Buffer));
      else h.onMessage(data.toString());
    });
    ws.on('close', (code, reason) => h.onClose(code, reason.toString()));
    ws.on('error', (e) => h.onError(e));
    return {
      send: (d) => ws.send(d),
      close: (code, reason) => { try { if (ws.readyState === WebSocket.OPEN) ws.close(code ?? 1000, reason); else ws.terminate(); } catch { ws.terminate(); } },
    };
  }
}
