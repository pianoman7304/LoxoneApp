/**
 * Dev bridge: lets a plain browser (vite dev, Playwright) talk to a Miniserver or the mock.
 *   GET /bridge/defaults           -> prefill info from .env.local (never the password)
 *   GET /bridge/http?host&port&tls&path -> relays a plain HTTP GET
 *   WS  /bridge/ws?host&port&tls   -> relays the Loxone WebSocket frame by frame
 * Only listens on 127.0.0.1 and only relays to the mock or to LOX_HOST (no open proxy).
 * Defence in depth: when read-only, control commands in client frames are refused here too.
 */
import http from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { buildHeader } from '../../src/lib/loxone/framing';
import { isCommandAllowed } from '../../src/lib/loxone/readonly';
import { NodeTransport } from '../shared/nodeTransport';
import { WS_PATH, WS_PROTOCOL, targetUrl, type Target } from '../../src/lib/loxone/transport';

export interface BridgeOptions {
  port?: number;
  mockHost?: string;
  mockPort?: number;
  env?: Record<string, string | undefined>;
  log?: (m: string) => void;
}

export interface Bridge { port: number; blocked: string[]; close(): Promise<void> }

const isLocal = (h: string) => h === '127.0.0.1' || h === 'localhost' || h === '::1';

export async function startBridge(opts: BridgeOptions = {}): Promise<Bridge> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? (() => undefined);
  const mockPort = opts.mockPort ?? Number(env.MOCK_PORT ?? 7777);
  const realHost = env.LOX_HOST?.trim();
  const node = new NodeTransport();
  const blocked: string[] = [];

  const readOnlyFor = (host: string): boolean => {
    if (env.LOX_READONLY !== undefined && env.LOX_READONLY !== '') return env.LOX_READONLY === '1';
    return !isLocal(host); // default: read-only for anything that is not the local mock
  };
  const allowedTarget = (t: Target) => isLocal(t.host) || (!!realHost && t.host === realHost) || t.host.endsWith('.dyndns.loxonecloud.com') || t.host === 'connect.loxonecloud.com';
  const parseTarget = (q: URLSearchParams): Target => ({ host: q.get('host') ?? '127.0.0.1', port: Number(q.get('port') ?? 80), tls: q.get('tls') === '1' });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      if (url.pathname === '/bridge/defaults') {
        const hasReal = !!realHost;
        return json(200, {
          host: hasReal ? realHost : '127.0.0.1',
          port: hasReal ? Number(env.LOX_PORT ?? (env.LOX_TLS === '1' ? 443 : 80)) : mockPort,
          tls: hasReal ? env.LOX_TLS === '1' : false,
          user: hasReal ? env.LOX_USER ?? '' : 'demo',
          serial: env.LOX_SERIAL ?? '',
          readOnly: readOnlyFor(hasReal ? realHost! : '127.0.0.1'),
          mock: !hasReal,
          mockHost: '127.0.0.1', mockPort,
        });
      }
      if (url.pathname === '/bridge/http') {
        const t = parseTarget(url.searchParams);
        if (!allowedTarget(t)) return json(403, { error: 'target not allowed' });
        const path = url.searchParams.get('path') ?? '/';
        if (!/^\/(jdev\/(cfg\/api|sys\/getPublicKey|sys\/getkey2?\/.*)|data\/LoxAPP3\.json|getip\?snr=.*)$/.test(path)) return json(403, { error: 'path not allowed' });
        const r = await node.http(t, path);
        return json(200, r);
      }
      res.writeHead(404); res.end('not found');
    } catch (e) {
      json(502, { error: (e as Error).message });
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/bridge/ws') { socket.destroy(); return; }
    const t = parseTarget(url.searchParams);
    if (!allowedTarget(t)) { socket.destroy(); return; }
    const readOnly = readOnlyFor(t.host);
    wss.handleUpgrade(req, socket, head, (client) => {
      const upstream = new WebSocket(targetUrl(t, 'ws', WS_PATH), WS_PROTOCOL, { rejectUnauthorized: false, handshakeTimeout: 10_000 });
      const queue: { data: RawData; isBinary: boolean }[] = [];
      upstream.on('open', () => { for (const q of queue.splice(0)) upstream.send(q.data, { binary: q.isBinary }); });
      client.on('message', (data: RawData, isBinary: boolean) => {
        if (!isBinary) {
          const cmd = data.toString();
          const ok = isCommandAllowed(cmd, readOnly) || /^\/?jdev\/sys\/f?enc\//.test(cmd);
          if (!ok) {
            blocked.push(cmd.slice(0, 80));
            log(`BLOCKED (read-only): ${cmd.replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, '<uuid>').slice(0, 60)}`);
            const reply = JSON.stringify({ LL: { control: cmd.replace(/^jdev\//, 'dev/'), value: 'read-only', Code: '403' } });
            client.send(buildHeader(0, Buffer.byteLength(reply)));
            client.send(reply);
            return;
          }
        }
        if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
        else queue.push({ data, isBinary });
      });
      upstream.on('message', (data: RawData, isBinary: boolean) => { if (client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary }); });
      const safeClose = (ws: WebSocket, code: number, reason: string) => {
        const c = code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006 ? code : 1011;
        try { ws.close(c, reason.slice(0, 100)); } catch { ws.terminate(); }
      };
      upstream.on('close', (code, reason) => safeClose(client, code === 1006 ? 4999 : code, reason.toString()));
      client.on('close', (code, reason) => safeClose(upstream, code, reason.toString()));
      upstream.on('error', () => safeClose(client, 4999, 'upstream error'));
      client.on('error', () => upstream.terminate());
    });
  });

  await new Promise<void>((r) => server.listen(opts.port ?? 8787, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return {
    port, blocked,
    close: async () => { for (const c of wss.clients) c.terminate(); wss.close(); await new Promise<void>((r) => server.close(() => r())); },
  };
}
