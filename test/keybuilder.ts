import { createHash } from "node:crypto";
import { encodeArmor } from "../src/opengp/armor";

export const NEW_FORMAT = "new" as const;
export const OLD_FORMAT = "old" as const;
export type PacketFormat = typeof NEW_FORMAT | typeof OLD_FORMAT;

/** Encodes a new-format OpenPGP packet header + body. */
export function newPacket(tag: number, body: Uint8Array): Uint8Array {
  const header: number[] = [0xc0 | (tag & 0x3f)];
  if (body.length < 192) {
    header.push(body.length);
  } else if (body.length < 8384) {
    const adjusted = body.length - 192;
    header.push((adjusted >> 8) + 192, adjusted & 0xff);
  } else {
    header.push(255, (body.length >>> 24) & 0xff, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff);
  }
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

/** Encodes an old-format OpenPGP packet header + body (1-byte length). */
export function oldPacket(tag: number, body: Uint8Array): Uint8Array {
  if (body.length > 255) throw new Error("oldPacket test helper only supports 1-byte lengths");
  const out = new Uint8Array(2 + body.length);
  out[0] = 0x80 | ((tag & 0x0f) << 2) | 0;
  out[1] = body.length;
  out.set(body, 2);
  return out;
}

export function concat(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function uint32BE(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
}

export function uint16BE(value: number): Uint8Array {
  return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}

export function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export interface SyntheticKeyOptions {
  createdAt?: number;
  algorithm?: number;
  uid?: string;
  extraPackets?: Uint8Array[];
  format?: PacketFormat;
  includeSignature?: boolean;
  includeSubkey?: boolean;
  keyMaterial?: Uint8Array;
  version?: 4 | 6;
}

export interface SyntheticKey {
  binary: Uint8Array;
  armored: string;
  fingerprint: string;
  keyId: string;
  keyBody: Uint8Array;
}

/** Builds a structurally valid version 4 public key packet body. */
export function makePublicKeyBody(createdAt: number, algorithm = 1): Uint8Array {
  if (algorithm === 1) {
    // RSA: two MPIs (n, e)
    const n = new Uint8Array([0x00, 0x40, ...Array.from({ length: 8 }, (_, i) => (createdAt + i * 7) & 0xff)]);
    const e = new Uint8Array([0x00, 0x11, 0x01, 0x00, 0x01]);
    return concat(new Uint8Array([4]), uint32BE(createdAt), new Uint8Array([1]), n, e);
  }
  // Generic algorithm with opaque non-empty material for unknown-algorithm tests.
  return concat(new Uint8Array([4]), uint32BE(createdAt), new Uint8Array([algorithm]), new Uint8Array([0xaa, 0xbb, 0xcc]));
}

export function makePublicKeyBodyV6(createdAt: number, algorithm = 1): Uint8Array {
  const v4 = makePublicKeyBody(createdAt, algorithm);
  const material = v4.subarray(6);
  return concat(new Uint8Array([6]), uint32BE(createdAt), new Uint8Array([algorithm]), uint32BE(material.length), material);
}

export function fingerprintOf(keyBody: Uint8Array): string {
  const input = concat(new Uint8Array([0x99]), uint16BE(keyBody.length), keyBody);
  return createHash("sha1").update(input).digest("hex").toUpperCase();
}

export function fingerprintOfV6(keyBody: Uint8Array): string {
  const input = concat(new Uint8Array([0x9b]), uint32BE(keyBody.length), keyBody);
  return createHash("sha256").update(input).digest("hex").toUpperCase();
}

export function buildSyntheticKey(options: SyntheticKeyOptions = {}): SyntheticKey {
  const createdAt = options.createdAt ?? 1700000000;
  const format = options.format ?? NEW_FORMAT;
  const makePacket = format === OLD_FORMAT ? oldPacket : newPacket;
  const version = options.version ?? 4;
  const keyBody = options.keyMaterial ?? (version === 6 ? makePublicKeyBodyV6(createdAt, options.algorithm ?? 1) : makePublicKeyBody(createdAt, options.algorithm ?? 1));
  const packets: Uint8Array[] = [makePacket(6, keyBody)];
  const uid = options.uid ?? "Test User <test@example.org>";
  packets.push(makePacket(13, ascii(uid)));
  if (options.includeSignature) {
    packets.push(makePacket(2, new Uint8Array([4, 0, 1, 2, 3, 4])));
  }
  if (options.includeSubkey) {
    const subkeyBody = version === 6 ? makePublicKeyBodyV6(createdAt + 3600, 1) : makePublicKeyBody(createdAt + 3600, 1);
    packets.push(makePacket(14, subkeyBody));
  }
  for (const extra of options.extraPackets ?? []) packets.push(extra);
  const binary = concat(...packets);
  const fingerprint = version === 6 ? fingerprintOfV6(keyBody) : fingerprintOf(keyBody);
  return {
    binary,
    armored: encodeArmor(binary),
    fingerprint,
    keyId: version === 6 ? fingerprint.slice(0, 16) : fingerprint.slice(-16),
    keyBody,
  };
}
