/**
 * Loxone UUIDs. Binary layout: uint32 LE, uint16 LE, uint16 LE, 8 raw bytes.
 * String form (as in LoxAPP3.json): "%08x-%04x-%04x-%02x{8}" i.e. 8-4-4-16 hex digits.
 */
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function bytesToUuid(view: DataView, offset = 0): string {
  const d1 = view.getUint32(offset, true).toString(16).padStart(8, '0');
  const d2 = view.getUint16(offset + 4, true).toString(16).padStart(4, '0');
  const d3 = view.getUint16(offset + 6, true).toString(16).padStart(4, '0');
  let d4 = '';
  for (let i = 0; i < 8; i++) d4 += HEX[view.getUint8(offset + 8 + i)];
  return `${d1}-${d2}-${d3}-${d4}`;
}

export function uuidToBytes(uuid: string): Uint8Array {
  const m = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{16})$/i.exec(uuid);
  if (!m) throw new Error(`Invalid Loxone UUID: ${uuid}`);
  const out = new Uint8Array(16);
  const v = new DataView(out.buffer);
  v.setUint32(0, parseInt(m[1], 16), true);
  v.setUint16(4, parseInt(m[2], 16), true);
  v.setUint16(6, parseInt(m[3], 16), true);
  for (let i = 0; i < 8; i++) out[8 + i] = parseInt(m[4].slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{16}$/i.test(s);
}
