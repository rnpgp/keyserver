import { Base64DecodeError, decodeBase64, encodeBase64 } from "./base64";
import { bytesEqual } from "./bytes";
import { crc24Bytes } from "./crc24";
import { OpenPgpError } from "./errors";

export const PUBLIC_KEY_ARMOR_TYPE = "PGP PUBLIC KEY BLOCK";

const BEGIN_LINE = /^-----BEGIN PGP ([A-Z0-9 ]+)-----\s*$/;

/**
 * Decodes an ASCII-armored OpenPGP block. Only public key blocks are accepted;
 * private/secret key blocks and any other armor type are rejected. A present
 * CRC-24 checksum is verified. Trailing text after the end line is rejected.
 */
export function decodeArmor(input: string): Uint8Array {
  let text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (text.length === 0) {
    throw new OpenPgpError("empty", "The key input is empty.");
  }
  const lines = text.split("\n");
  const beginMatch = BEGIN_LINE.exec(lines[0] ?? "");
  if (!beginMatch) {
    throw new OpenPgpError(
      "invalid_armor",
      "Input is not an ASCII-armored OpenPGP public key block (expected a -----BEGIN PGP PUBLIC KEY BLOCK----- line).",
    );
  }
  const armorType = beginMatch[1]!;
  if (armorType === "PRIVATE KEY BLOCK" || armorType === "SECRET KEY BLOCK") {
    throw new OpenPgpError(
      "secret_key_rejected",
      "This is a private key block. Export only the public key and upload that instead.",
    );
  }
  if (armorType !== "PUBLIC KEY BLOCK") {
    throw new OpenPgpError(
      "unsupported_armor_type",
      `Unsupported armor type "PGP ${armorType}". Expected a "PGP PUBLIC KEY BLOCK".`,
    );
  }

  let index = 1;
  while (index < lines.length) {
    const line = lines[index]!.trimEnd();
    if (line === "") break;
    if (!/^[A-Za-z][A-Za-z0-9-]*: ?/.test(line) || /[\u0000-\u001f\u007f]/.test(line)) {
      throw new OpenPgpError("invalid_armor", "Armor headers must contain a name and a value separated by a colon.");
    }
    index++;
  }
  if (index >= lines.length) {
    throw new OpenPgpError("invalid_armor", "Armor block is missing the blank line before its body.");
  }
  index++; // skip separator line

  const endLine = `-----END PGP ${armorType}-----`;
  const bodyLines: string[] = [];
  let checksumLine: string | null = null;
  let sawEnd = false;
  for (; index < lines.length; index++) {
    const rawLine = lines[index]!;
    const line = rawLine.trim();
    if (rawLine.trimEnd() === endLine) {
      sawEnd = true;
      index++;
      break;
    }
    if (rawLine.startsWith("-----")) {
      throw new OpenPgpError("invalid_armor", "Armor block has a misplaced armor delimiter.");
    }
    if (line === "") continue;
    if (line.startsWith("=")) {
      if (checksumLine !== null) {
        throw new OpenPgpError("invalid_armor", "Armor block has more than one checksum line.");
      }
      checksumLine = line.slice(1);
      continue;
    }
    if (checksumLine !== null) {
      throw new OpenPgpError("invalid_armor", "The armor checksum must be the last line before the end delimiter.");
    }
    bodyLines.push(line);
  }
  if (!sawEnd) {
    throw new OpenPgpError("invalid_armor", "Armor block is missing its -----END PGP PUBLIC KEY BLOCK----- line.");
  }
  const trailing = lines.slice(index).join("\n").trim();
  if (trailing.length > 0) {
    throw new OpenPgpError("trailing_garbage", "Unexpected text follows the armored public key block.");
  }
  const base64Text = bodyLines.join("");
  if (base64Text.length === 0) {
    throw new OpenPgpError("invalid_armor", "Armor block contains no key data.");
  }
  let data: Uint8Array;
  try {
    data = decodeBase64(base64Text);
  } catch (cause) {
    const detail = cause instanceof Base64DecodeError ? cause.message : "invalid base64";
    throw new OpenPgpError("invalid_armor", `Armor payload is not valid base64: ${detail}.`);
  }
  if (data.length === 0) {
    throw new OpenPgpError("invalid_armor", "Armor block contains no key data.");
  }
  if (checksumLine !== null) {
    if (!/^[A-Za-z0-9+/]{4}$/.test(checksumLine)) {
      throw new OpenPgpError("invalid_armor", "Armor checksum is malformed.");
    }
    let checksumBytes: Uint8Array;
    try {
      checksumBytes = decodeBase64(checksumLine);
    } catch {
      throw new OpenPgpError("invalid_armor", "Armor checksum is malformed.");
    }
    if (checksumBytes.length !== 3 || !bytesEqual(checksumBytes, crc24Bytes(data))) {
      throw new OpenPgpError("armor_crc_mismatch", "The armor checksum does not match the key data.");
    }
  }
  return data;
}

/** Encodes binary key material as an OpenPGP ASCII-armored public key block. */
export function encodeArmor(data: Uint8Array, type = PUBLIC_KEY_ARMOR_TYPE): string {
  const base64 = encodeBase64(data);
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += 64) {
    lines.push(base64.slice(i, i + 64));
  }
  const checksum = encodeBase64(crc24Bytes(data));
  return [`-----BEGIN ${type}-----`, "", ...lines, `=${checksum}`, `-----END ${type}-----`, ""].join("\n");
}
