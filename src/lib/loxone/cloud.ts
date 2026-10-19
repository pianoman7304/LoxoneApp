import type { Target, Transport } from './transport';

/** Gen2 Miniserver cloud host: {ip-dashes}.{serial}.dyndns.loxonecloud.com */
export function cloudDnsHost(ip: string, serial: string): string {
  const dashed = ip.includes(':') ? ip.replace(/:/g, '-') : ip.replace(/\./g, '-');
  return `${dashed}.${serial.replace(/[^0-9A-Fa-f]/g, '').toUpperCase()}.dyndns.loxonecloud.com`;
}

/**
 * Remote Connect lookup: https://connect.loxonecloud.com/getip?snr={serial}
 * Response (value): {"cmdcnt":1,"IP":"1.2.3.4","IPHTTPS":"1.2.3.4:443","Code":"200",...}.
 * Not exercised against a real cloud in automated tests.
 */
export async function resolveRemote(transport: Transport, serial: string): Promise<Target> {
  const res = await transport.http({ host: 'connect.loxonecloud.com', port: 443, tls: true }, `/getip?snr=${encodeURIComponent(serial)}`);
  if (res.status !== 200) throw new Error(`Remote Connect lookup failed (${res.status})`);
  const outer = JSON.parse(res.body);
  const raw = outer?.LL?.value ?? outer;
  const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const ipPort: string | undefined = v.IPHTTPS ?? v.IP;
  if (!ipPort) throw new Error('Remote Connect lookup returned no address');
  const m = /^\[?([0-9a-f:.]+)\]?(?::(\d+))?$/i.exec(ipPort);
  if (!m) throw new Error('Unrecognised address from Remote Connect');
  return { host: cloudDnsHost(m[1], serial), port: m[2] ? parseInt(m[2], 10) : 443, tls: true };
}
