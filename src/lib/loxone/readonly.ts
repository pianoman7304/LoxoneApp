/**
 * Read-only guard. In read-only mode the client refuses to send any command that could change
 * Miniserver state. Everything is deny-by-default; only the allow-list below passes.
 * The *plain* command is checked (before command encryption).
 */
const norm = (c: string) => c.replace(/^\/+/, '').replace(/^jdev\//, 'dev/');

const ALLOWED_EXACT = new Set([
  'keepalive',
  'dev/sps/enablebinstatusupdate',
  'dev/sps/LoxAPPversion3',
  'dev/cfg/api',
  'dev/cfg/apiKey',
  'dev/sys/getPublicKey',
  'dev/sys/getkey',
  'dev/sys/keyexchange',
  'data/LoxAPP3.json',
  'statistics.json',
]);

const ALLOWED_PREFIX = [
  'dev/sys/getkey2/',
  'dev/sys/getkey/',
  'dev/sys/getjwt/',
  'dev/sys/refreshjwt/',
  'dev/sys/checktoken/',
  'dev/sys/keyexchange/',
  'dev/sys/getvisusalt/',
  'dev/sys/killtoken/',
  'dev/sps/checkuservisupwd/',
  'authwithtoken/',
  'dev/sps/getStatisticInfo/',
  'dev/sps/getStatistic/',
  'binstatisticdata/',
  'statistics.json/',
];

/** Control sub-commands that only read. */
const READ_IO = new Set(['gethistory', 'state', 'all']);

export function isCommandAllowed(command: string, readOnly: boolean): boolean {
  if (!readOnly) return true;
  const c = norm(command);
  if (ALLOWED_EXACT.has(c)) return true;
  if (ALLOWED_PREFIX.some((p) => c.startsWith(p))) return true;
  const m = /^dev\/sps\/io\/([^/]+)\/([^/?]+)/.exec(c);
  if (m && READ_IO.has(m[2])) return true;
  return false;
}

export class ReadOnlyError extends Error {
  constructor(public readonly command: string) {
    super(`Read-only mode: refused to send "${command.replace(/\/[0-9a-f-]{20,}\//i, '/<uuid>/').slice(0, 80)}"`);
    this.name = 'ReadOnlyError';
  }
}

export function assertCommandAllowed(command: string, readOnly: boolean): void {
  if (!isCommandAllowed(command, readOnly)) throw new ReadOnlyError(command);
}
