/**
 * Dev bridge: lets a plain browser (vite dev, Playwright) talk to a Miniserver or the mock.
 *   GET /bridge/defaults           -> prefill info from .env.local (never the password)
 *   GET /bridge/http?host&port&tls&path -> relays a plain HTTP GET
 *   WS  /bridge/ws?host&port&tls   -> relays the Loxone WebSocket frame by frame
 * Only listens on 127.0.0.1 and only relays to the mock or to LOX_HOST (no open proxy).
 * Defence in depth: when read-only, control commands in client frames are refused here too.
 *  - Origin check (F31b): the WebSocket upgrade and cross-origin HTTP are only accepted from the dev
 *    server origins, so another web page open in the developer's browser cannot drive the bridge.
 *  - `jdev/sys/enc` / `fenc` wrappers cannot be inspected, so in read-only mode they are only forwarded
 *    during the authentication phase of a connection (before `enablebinstatusupdate`), never afterwards,
 *    otherwise wrapping a command would defeat the read-only filter (F31a).
 */
import http from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { buildHeader } from '@bramasole/core/loxone/framing';
import { isCommandAllowed } from '@bramasole/core/loxone/readonly';
import { NodeTransport } from '@bramasole/core/node/nodeTransport';
import { WS_PATH, WS_PROTOCOL, targetUrl, type Target } from '@bramasole/core/loxone/transport';

export interface BridgeOptions {
  port?: number;
  mockHost?: string;
  mockPort?: number;
  env?: Record<string, string | undefined>;
  /** origins that may use the bridge (default: the vite dev server on localhost/127.0.0.1/[::1], VITE_PORT) */
  allowedOrigins?: string[];
  /** accept upgrades without an Origin header (non-browser clients). Default false. */
  allowNoOrigin?: boolean;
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
  const vitePort = env.VITE_PORT ?? '5173';
  const origins = opts.allowedOrigins ?? [`http://localhost:${vitePort}`, `http://127.0.0.1:${vitePort}`, `http://[::1]:${vitePort}`, ...(env.BRIDGE_ORIGINS?.split(',').map((x) => x.trim()).filter(Boolean) ?? [])];
  /** a request without Origin is a same-origin GET (or a non-browser client); a present Origin must be allowed */
  const originOk = (origin: string | undefined, strict: boolean) => (origin === undefined ? !strict || !!opts.allowNoOrigin : origins.includes(origin));

  const readOnlyFor = (host: string): boolean => {
    if (env.LOX_READONLY !== undefined && env.LOX_READONLY !== '') return env.LOX_READONLY === '1';
    return !isLocal(host); // default: read-only for anything that is not the local mock
  };
  const allowedTarget = (t: Target) => isLocal(t.host) || (!!realHost && t.host === realHost) || t.host.endsWith('.dyndns.loxonecloud.com') || t.host === 'connect.loxonecloud.com';
  const parseTarget = (q: URLSearchParams): Target => ({ host: q.get('host') ?? '127.0.0.1', port: Number(q.get('port') ?? 80), tls: q.get('tls') === '1' });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!originOk(req.headers.origin, false)) { res.writeHead(403, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'origin not allowed' })); return; }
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
    if (!originOk(req.headers.origin, true)) { blocked.push(`origin:${req.headers.origin ?? '(none)'}`); socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    const t = parseTarget(url.searchParams);
    if (!allowedTarget(t)) { socket.destroy(); return; }
    const readOnly = readOnlyFor(t.host);
    wss.handleUpgrade(req, socket, head, (client) => {
      const upstream = new WebSocket(targetUrl(t, 'ws', WS_PATH), WS_PROTOCOL, { rejectUnauthorized: false, handshakeTimeout: 10_000 });
      const queue: { data: RawData; isBinary: boolean }[] = [];
      let authPhase = true;
      upstream.on('open', () => { for (const q of queue.splice(0)) upstream.send(q.data, { binary: q.isBinary }); });
      client.on('message', (data: RawData, isBinary: boolean) => {
        if (!isBinary) {
          const cmd = data.toString();
          const ok = isCommandAllowed(cmd, readOnly) || (authPhase && /^\/?jdev\/sys\/f?enc\//.test(cmd));
          if (ok && /^\/?jdev\/sps\/enablebinstatusupdate$/.test(cmd)) authPhase = false;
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
