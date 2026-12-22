import { describe, expect, it } from 'vitest';
import { FrameParser, type LoxMessage, buildHeader, encodeTextEvents, encodeValueEvents, parseHeader, parseTextEvents, parseValueEvents } from '@bramasole/core/loxone/framing';
import { bytesToUuid, isUuid, uuidToBytes } from '@bramasole/core/loxone/uuid';

const U1 = '0b2c3d4e-0123-4567-ffff0123456789ab';
const U2 = '12917710-0034-43af-ffff11707f41df48';

function collect(): { parser: FrameParser; out: LoxMessage[] } {
  const out: LoxMessage[] = [];
  return { parser: new FrameParser((m) => out.push(m)), out };
}

describe('uuid', () => {
  it('round-trips string -> bytes -> string', () => {
    for (const u of [U1, U2, '00000000-0000-0000-0000000000000000', 'ffffffff-ffff-ffff-ffffffffffffffff']) {
      const b = uuidToBytes(u);
      expect(b.length).toBe(16);
      expect(bytesToUuid(new DataView(b.buffer), 0)).toBe(u);
    }
  });
  it('uses little-endian for the first three groups and raw order for the last 8 bytes', () => {
    const b = uuidToBytes('11223344-5566-7788-99aabbccddeeff00');
    expect([...b]).toEqual([0x44, 0x33, 0x22, 0x11, 0x66, 0x55, 0x88, 0x77, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x00]);
  });
  it('formats as 8-4-4-16 (not 8-4-4-4-12)', () => {
    const u = bytesToUuid(new DataView(new Uint8Array(16).buffer));
    expect(u.split('-').map((p) => p.length)).toEqual([8, 4, 4, 16]);
    expect(isUuid(u)).toBe(true);
    expect(isUuid('00000000-0000-0000-0000-000000000000')).toBe(false);
  });
  it('rejects malformed uuids', () => {
    expect(() => uuidToBytes('nope')).toThrow();
  });
});

describe('message header', () => {
  it('parses id, info flags and length', () => {
    const h = parseHeader(buildHeader(2, 48))!;
    expect(h).toEqual({ id: 2, info: 0, len: 48, estimated: false });
    expect(parseHeader(buildHeader(3, 1000, true))!.estimated).toBe(true);
  });
  it('rejects wrong size or magic', () => {
    expect(parseHeader(new Uint8Array(7))).toBeNull();
    expect(parseHeader(new Uint8Array([4, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe('FrameParser', () => {
  it('handles header and payload as separate messages (value table)', () => {
    const { parser, out } = collect();
    const payload = encodeValueEvents([{ uuid: U1, value: 21.5 }, { uuid: U2, value: -3 }], uuidToBytes);
    parser.feed(buildHeader(2, payload.length));
    expect(out).toHaveLength(0);
    expect(parser.awaitingPayload).toBe(true);
    parser.feed(payload);
    expect(out).toEqual([{ kind: 'values', events: [{ uuid: U1, value: 21.5 }, { uuid: U2, value: -3 }] }]);
    expect(parser.awaitingPayload).toBe(false);
  });

  it('accepts ArrayBuffer frames', () => {
    const { parser, out } = collect();
    const payload = encodeValueEvents([{ uuid: U1, value: 1 }], uuidToBytes);
    parser.feed(buildHeader(2, 24).buffer as ArrayBuffer);
    parser.feed(payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer);
    expect(out[0]).toMatchObject({ kind: 'values' });
  });

  it('ignores an estimated header and uses the exact one that follows', () => {
    const { parser, out } = collect();
    const payload = encodeValueEvents([{ uuid: U1, value: 7 }], uuidToBytes);
    parser.feed(buildHeader(2, 99999, true));
    expect(parser.awaitingPayload).toBe(false);
    parser.feed(buildHeader(2, payload.length));
    parser.feed(payload);
    expect(out).toEqual([{ kind: 'values', events: [{ uuid: U1, value: 7 }] }]);
  });

  it('emits keepalive and out-of-service without waiting for a payload', () => {
    const { parser, out } = collect();
    parser.feed(buildHeader(6, 0));
    parser.feed(buildHeader(5, 0));
    expect(out).toEqual([{ kind: 'keepalive' }, { kind: 'outOfService' }]);
    expect(parser.awaitingPayload).toBe(false);
  });

  it('decodes text messages and files', () => {
    const { parser, out } = collect();
    const text = '{"LL":{"control":"dev/sps/x","value":"1","Code":"200"}}';
    parser.feed(buildHeader(0, text.length));
    parser.feed(text);
    parser.feed(buildHeader(0, 5));
    parser.feed(new TextEncoder().encode('héllo'));
    parser.feed(buildHeader(1, 3));
    parser.feed(new Uint8Array([1, 2, 3]));
    expect(out[0]).toEqual({ kind: 'text', text });
    expect(out[1]).toEqual({ kind: 'text', text: 'héllo' });
    expect(out[2]).toMatchObject({ kind: 'file' });
    expect([...(out[2] as any).data]).toEqual([1, 2, 3]);
  });

  it('resyncs on a stray non-header binary frame and on a header arriving instead of the payload', () => {
    const { parser, out } = collect();
    parser.feed(new Uint8Array([9, 9, 9]));
    expect(out).toHaveLength(0);
    parser.feed(buildHeader(2, 24)); // promised payload never arrives...
    parser.feed(buildHeader(6, 0)); // ...a new header does
    expect(out).toEqual([{ kind: 'keepalive' }]);
  });

  it('decodes text events including icon uuid and 4-byte padding', () => {
    const texts = [
      { uuid: U1, iconUuid: U2, text: 'a' },
      { uuid: U2, iconUuid: U1, text: 'Wärmepumpe: Heizbetrieb' },
      { uuid: U1, iconUuid: U1, text: '1234' },
      { uuid: U2, iconUuid: U2, text: '' },
    ];
    const payload = encodeTextEvents(texts, uuidToBytes);
    expect(payload.length % 4).toBe(0);
    expect(parseTextEvents(payload)).toEqual(texts);
    const { parser, out } = collect();
    parser.feed(buildHeader(3, payload.length));
    parser.feed(payload);
    expect(out[0]).toEqual({ kind: 'texts', events: texts });
  });

  it('pads text events exactly: 36 header bytes + len rounded up to 4', () => {
    const one = encodeTextEvents([{ uuid: U1, iconUuid: U2, text: 'abcde' }], uuidToBytes);
    expect(one.length).toBe(36 + 8);
    expect(new DataView(one.buffer).getUint32(32, true)).toBe(5);
  });

  it('parses multi-event value tables and ignores a trailing partial record', () => {
    const p = encodeValueEvents(Array.from({ length: 10 }, (_, i) => ({ uuid: U1, value: i })), uuidToBytes);
    expect(parseValueEvents(p)).toHaveLength(10);
    expect(parseValueEvents(p.subarray(0, 24 * 9 + 10))).toHaveLength(9);
  });
});
