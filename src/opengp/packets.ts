import { concatBytes, readUint16BE, readUint32BE } from "./bytes";
import { OpenPgpError } from "./errors";

export interface Packet {
  tag: number;
  body: Uint8Array;
}

export const TAG_SIGNATURE = 2;
export const TAG_SECRET_KEY = 5;
export const TAG_PUBLIC_KEY = 6;
export const TAG_SECRET_SUBKEY = 7;
export const TAG_USER_ID = 13;
export const TAG_PUBLIC_SUBKEY = 14;
export const TAG_USER_ATTRIBUTE = 17;

const MAX_PACKETS = 10_000;
const MAX_PARTIAL_CHUNKS = 4096;

function truncated(message = "The OpenPGP packet stream is truncated."): OpenPgpError {
  return new OpenPgpError("truncated_packet", message);
}

function rejectSecretKey(): never {
  throw new OpenPgpError(
    "secret_key_rejected",
    "The input contains a secret-key packet. Export only the public key and upload that instead.",
  );
}

function checkSecretTag(tag: number): void {
  if (tag === TAG_SECRET_KEY || tag === TAG_SECRET_SUBKEY) rejectSecretKey();
}

interface NewLength {
  length: number;
  partial: boolean;
  next: number;
}

function readNewFormatLength(bytes: Uint8Array, start: number): NewLength {
  if (start >= bytes.length) throw truncated();
  const first = bytes[start]!;
  if (first < 192) {
    return { length: first, partial: false, next: start + 1 };
  }
  if (first < 224) {
    if (start + 2 > bytes.length) throw truncated();
    const length = ((first - 192) << 8) + bytes[start + 1]! + 192;
    return { length, partial: false, next: start + 2 };
  }
  if (first === 255) {
    if (start + 5 > bytes.length) throw truncated();
    const length = readUint32BE(bytes, start + 1);
    return { length, partial: false, next: start + 5 };
  }
  // 224..254: partial body length, 2^(n & 0x1f) octets.
  return { length: 1 << (first & 0x1f), partial: true, next: start + 1 };
}

/**
 * Scans a binary OpenPGP packet stream and returns each packet's tag and body.
 * Old- and new-format headers are supported, including new-format partial body
 * lengths. Secret-key packets (tags 5 and 7) are rejected anywhere in the stream.
 */
export function parsePackets(bytes: Uint8Array): Packet[] {
  const packets: Packet[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (packets.length >= MAX_PACKETS) {
      throw new OpenPgpError("invalid_packet", "The packet stream contains too many packets.");
    }
    const headerStart = offset;
    const first = bytes[offset]!;
    if ((first & 0x80) === 0) {
      throw new OpenPgpError(
        packets.length > 0 ? "trailing_garbage" : "invalid_packet",
        packets.length > 0
          ? "Unexpected bytes follow the last OpenPGP packet."
          : "Input is not an OpenPGP packet stream.",
      );
    }
    let tag: number;
    let body: Uint8Array;
    if ((first & 0x40) === 0) {
      // Old format: 1 0 tag(4) length-type(2)
      tag = (first >> 2) & 0x0f;
      if (tag === 0) {
        throw new OpenPgpError("invalid_packet", "Packet tag 0 is reserved.");
      }
      checkSecretTag(tag);
      const lengthType = first & 0x03;
      offset += 1;
      let length: number;
      if (lengthType === 0) {
        if (offset + 1 > bytes.length) throw truncated();
        length = bytes[offset]!;
        offset += 1;
      } else if (lengthType === 1) {
        if (offset + 2 > bytes.length) throw truncated();
        length = readUint16BE(bytes, offset);
        offset += 2;
      } else if (lengthType === 2) {
        if (offset + 4 > bytes.length) throw truncated();
        length = readUint32BE(bytes, offset);
        offset += 4;
      } else {
        length = bytes.length - offset;
      }
      if (offset + length > bytes.length) {
        throw truncated(`Packet ${packets.length + 1} (tag ${tag}) is truncated.`);
      }
      body = bytes.subarray(offset, offset + length);
      offset += length;
    } else {
      // New format: 1 1 tag(6)
      tag = first & 0x3f;
      if (tag === 0) {
        throw new OpenPgpError("invalid_packet", "Packet tag 0 is reserved.");
      }
      checkSecretTag(tag);
      offset += 1;
      let info = readNewFormatLength(bytes, offset);
      offset = info.next;
      if (!info.partial) {
        if (offset + info.length > bytes.length) {
          throw truncated(`Packet ${packets.length + 1} (tag ${tag}) is truncated.`);
        }
        body = bytes.subarray(offset, offset + info.length);
        offset += info.length;
      } else {
        const chunks: Uint8Array[] = [];
        let length = info.length;
        let partial = true;
        while (partial) {
          if (chunks.length >= MAX_PARTIAL_CHUNKS) {
            throw new OpenPgpError(
              "invalid_packet",
              "Partial packet contains too many chunks.",
            );
          }
          if (offset + length > bytes.length) {
            throw truncated(`Partial packet ${packets.length + 1} (tag ${tag}) is truncated.`);
          }
          chunks.push(bytes.subarray(offset, offset + length));
          offset += length;
          const next = readNewFormatLength(bytes, offset);
          offset = next.next;
          length = next.length;
          partial = next.partial;
        }
        if (offset + length > bytes.length) {
          throw truncated(`Partial packet ${packets.length + 1} (tag ${tag}) is truncated.`);
        }
        if (chunks.length >= MAX_PARTIAL_CHUNKS) {
          throw new OpenPgpError(
            "invalid_packet",
            "Partial packet contains too many chunks.",
          );
        }
        chunks.push(bytes.subarray(offset, offset + length));
        offset += length;
        body = concatBytes(chunks);
      }
    }
    if (offset <= headerStart) {
      throw new OpenPgpError("invalid_packet", "Packet parser made no progress.");
    }
    packets.push({ tag, body });
  }
  return packets;
}
