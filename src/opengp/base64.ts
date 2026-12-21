const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const LOOKUP: Record<string, number> = {};
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET[i]!] = i;

export class Base64DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Base64DecodeError";
  }
}

export function encodeBase64(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.length; i += 3) {
    const b0 = data[i]!;
    const b1 = data[i + 1];
    const b2 = data[i + 2];
    out += ALPHABET[b0 >> 2]!;
    out += ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)]!;
    out += b1 === undefined ? "=" : ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)]!;
    out += b2 === undefined ? "=" : ALPHABET[b2 & 0x3f]!;
  }
  return out;
}

/** Strict base64 decoder: standard alphabet, optional trailing padding, no whitespace. */
export function decodeBase64(input: string): Uint8Array {
  if (input.length === 0) return new Uint8Array(0);
  if (input.length % 4 !== 0) {
    throw new Base64DecodeError("Base64 data length must be a multiple of 4");
  }
  let padding = 0;
  if (input.endsWith("==")) padding = 2;
  else if (input.endsWith("=")) padding = 1;
  const dataEnd = input.length - padding;
  const out = new Uint8Array((input.length / 4) * 3 - padding);
  let outIndex = 0;
  for (let i = 0; i < input.length; i += 4) {
    const isLast = i + 4 === input.length;
    const c0 = decodeChar(input[i]!, isLast, dataEnd, i);
    const c1 = decodeChar(input[i + 1]!, isLast, dataEnd, i + 1);
    const c2 = isLast && padding === 2 ? 0 : decodeChar(input[i + 2]!, isLast, dataEnd, i + 2);
    const c3 = isLast && padding >= 1 ? 0 : decodeChar(input[i + 3]!, isLast, dataEnd, i + 3);
    if (isLast && padding === 2 && (c1 & 0x0f) !== 0) {
      throw new Base64DecodeError("Non-zero base64 padding bits");
    }
    if (isLast && padding === 1 && (c2 & 0x03) !== 0) {
      throw new Base64DecodeError("Non-zero base64 padding bits");
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIndex < out.length) out[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < out.length) out[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < out.length) out[outIndex++] = triple & 0xff;
  }
  return out;
}

function decodeChar(ch: string, isLastBlock: boolean, dataEnd: number, index: number): number {
  if (ch === "=") {
    if (!isLastBlock || index < dataEnd) throw new Base64DecodeError("Invalid base64 padding");
    return 0;
  }
  const value = LOOKUP[ch];
  if (value === undefined) throw new Base64DecodeError("Invalid base64 character");
  if (index >= dataEnd) throw new Base64DecodeError("Invalid base64 padding");
  return value;
}
