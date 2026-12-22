import { bytesToUuid } from './uuid';

/** Header identifiers (2nd byte of the 8-byte message header). */
export const MsgId = {
  Text: 0,
  File: 1,
  Values: 2,
  Texts: 3,
  Daytimer: 4,
  OutOfService: 5,
  Keepalive: 6,
  Weather: 7,
} as const;

export interface ValueEvent { uuid: string; value: number }
export interface TextEvent { uuid: string; iconUuid: string; text: string }

export type LoxMessage =
  | { kind: 'text'; text: string }
  | { kind: 'file'; data: Uint8Array }
  | { kind: 'values'; events: ValueEvent[] }
  | { kind: 'texts'; events: TextEvent[] }
  | { kind: 'daytimer'; data: Uint8Array }
  | { kind: 'weather'; data: Uint8Array }
  | { kind: 'outOfService' }
  | { kind: 'keepalive'; rttMs?: number };

export interface Header { id: number; info: number; len: number; estimated: boolean }

export type RawFrame = string | ArrayBuffer | Uint8Array;

export function parseHeader(bytes: Uint8Array): Header | null {
  if (bytes.byteLength !== 8 || bytes[0] !== 0x03) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, 8);
  const info = bytes[2];
  return { id: bytes[1], info, len: v.getUint32(4, true), estimated: (info & 0x80) !== 0 };
}

export function buildHeader(id: number, len: number, estimated = false): Uint8Array {
  const out = new Uint8Array(8);
  out[0] = 0x03;
  out[1] = id;
  out[2] = estimated ? 0x80 : 0;
  new DataView(out.buffer).setUint32(4, len, true);
  return out;
}

export function parseValueEvents(data: Uint8Array): ValueEvent[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: ValueEvent[] = [];
  for (let o = 0; o + 24 <= data.byteLength; o += 24) {
    out.push({ uuid: bytesToUuid(v, o), value: v.getFloat64(o + 16, true) });
  }
  return out;
}

const utf8 = new TextDecoder();

/** Text event: UUID16 + iconUUID16 + uint32 len + utf8 text, padded to a multiple of 4 bytes. */
export function parseTextEvents(data: Uint8Array): TextEvent[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: TextEvent[] = [];
  let o = 0;
  while (o + 36 <= data.byteLength) {
    const uuid = bytesToUuid(v, o);
    const iconUuid = bytesToUuid(v, o + 16);
    const len = v.getUint32(o + 32, true);
    const start = o + 36;
    if (start + len > data.byteLength) break;
    out.push({ uuid, iconUuid, text: utf8.decode(data.subarray(start, start + len)) });
    o = start + ((len + 3) & ~3);
  }
  return out;
}

function toBytes(f: ArrayBuffer | Uint8Array): Uint8Array {
  return f instanceof Uint8Array ? f : new Uint8Array(f);
}

/**
 * Stateful header -> payload state machine. The Miniserver sends an 8-byte header as its
 * own WebSocket message, followed by the payload as a separate message. A header with the
 * "estimated" bit is always followed by an exact header, which replaces it.
 * Messages with ids 5 (out-of-service) and 6 (keepalive) have no payload.
 */
export class FrameParser {
  private pending: Header | null = null;
  /** Called with every complete message. */
  constructor(private readonly emit: (m: LoxMessage) => void) {}

  get awaitingPayload(): boolean { return this.pending !== null; }
  reset(): void { this.pending = null; }

  feed(frame: RawFrame): void {
    if (typeof frame === 'string') {
      // Some stacks deliver text payloads as strings.
      this.pending = null;
      this.emit({ kind: 'text', text: frame });
      return;
    }
    const bytes = toBytes(frame);
    if (this.pending === null) {
      const h = parseHeader(bytes);
      if (!h) return; // garbage while expecting a header: resync by dropping it
      if (h.estimated) return; // exact header follows; ignore the estimate
      if (h.id === MsgId.OutOfService) { this.emit({ kind: 'outOfService' }); return; }
      if (h.id === MsgId.Keepalive) { this.emit({ kind: 'keepalive' }); return; }
      this.pending = h;
      return;
    }
    // A payload is expected. If a fresh *exact* header shows up while the previous one
    // promised a non-8-byte payload, resync on the header instead.
    const h = this.pending;
    if (bytes.byteLength === 8 && bytes[0] === 0x03 && h.len !== 8) {
      const next = parseHeader(bytes);
      if (next && next.id <= 7) {
        this.pending = null;
        this.feed(bytes);
        return;
      }
    }
    this.pending = null;
    this.dispatch(h.id, bytes);
  }

  private dispatch(id: number, data: Uint8Array): void {
    switch (id) {
      case MsgId.Text: this.emit({ kind: 'text', text: utf8.decode(data) }); break;
      case MsgId.File: this.emit({ kind: 'file', data }); break;
      case MsgId.Values: this.emit({ kind: 'values', events: parseValueEvents(data) }); break;
      case MsgId.Texts: this.emit({ kind: 'texts', events: parseTextEvents(data) }); break;
      case MsgId.Daytimer: this.emit({ kind: 'daytimer', data }); break;
      case MsgId.Weather: this.emit({ kind: 'weather', data }); break;
      default: break;
    }
  }
}

// ---- encoders (used by the mock Miniserver and tests) ----

export function encodeValueEvents(events: ValueEvent[], uuidToBytes: (u: string) => Uint8Array): Uint8Array {
  const out = new Uint8Array(events.length * 24);
  const v = new DataView(out.buffer);
  events.forEach((e, i) => {
    out.set(uuidToBytes(e.uuid), i * 24);
    v.setFloat64(i * 24 + 16, e.value, true);
  });
  return out;
}

export function encodeTextEvents(events: TextEvent[], uuidToBytes: (u: string) => Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  const chunks = events.map((e) => {
    const t = enc.encode(e.text);
    const padded = (t.length + 3) & ~3;
    const c = new Uint8Array(36 + padded);
    c.set(uuidToBytes(e.uuid), 0);
    c.set(uuidToBytes(e.iconUuid), 16);
    new DataView(c.buffer).setUint32(32, t.length, true);
    c.set(t, 36);
    return c;
  });
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
