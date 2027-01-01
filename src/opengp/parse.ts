import { decodeArmor, encodeArmor } from "./armor";
import {
  algorithmName,
  algorithmPublicKeyMaterialLength,
} from "./algorithms";
import { bytesToHex, readUint32BE } from "./bytes";
import { OpenPgpError } from "./errors";
import {
  parsePackets,
  TAG_PUBLIC_KEY,
  TAG_PUBLIC_SUBKEY,
  TAG_SIGNATURE,
  TAG_USER_ATTRIBUTE,
  TAG_USER_ID,
} from "./packets";

export const DEFAULT_MAX_KEY_BYTES = 1024 * 1024;
export const MAX_UID_BYTES = 1024;
export const MAX_UIDS = 20;

export interface ParsedUid {
  uid: string;
  name: string | null;
  email: string | null;
}

export interface ParsedPublicKey {
  fingerprint: string;
  keyId: string;
  version: number;
  algorithm: number;
  createdAt: number;
  /** Primary key size in bits when known for the algorithm/curve, otherwise 0. */
  keyBits: number;
  uids: ParsedUid[];
  subkeyCount: number;
  /** Exact binary key material that was validated. */
  binary: Uint8Array;
}

export interface ParsePublicKeyOptions {
  maxBytes?: number;
}

/** Upper bound for armored text that could decode to a key of maxBytes. */
export function maxArmoredKeyBytes(maxKeyBytes: number): number {
  return Math.ceil((maxKeyBytes * 4) / 3) + Math.ceil(maxKeyBytes / 48) + 4096;
}

const ALLOWED_TAGS = new Set<number>([
  TAG_SIGNATURE,
  TAG_PUBLIC_KEY,
  TAG_USER_ID,
  TAG_PUBLIC_SUBKEY,
  TAG_USER_ATTRIBUTE,
  // Harmless marker/trust/padding packets may appear in exported key blocks.
  10,
  12,
  21,
]);

function looksLikeArmor(bytes: Uint8Array): boolean {
  let index = 0;
  if ((bytes.length >= 3) && (bytes[0] === 0xef) && (bytes[1] === 0xbb) && (bytes[2] === 0xbf)) {
    index = 3;
  }
  while (
    index < bytes.length &&
    (bytes[index] === 0x20 || bytes[index] === 0x09 || bytes[index] === 0x0a || bytes[index] === 0x0d)
  ) {
    index++;
  }
  const prefix = "-----BEGIN PGP ";
  if (bytes.length - index < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[index + i] !== prefix.charCodeAt(i)) return false;
  }
  return true;
}

interface KeyPacketInfo {
  version: number;
  algorithm: number;
  createdAt: number;
  keyBits: number;
  fingerprint: string;
  keyId: string;
}

function skipMpi(data: Uint8Array, offset: number): number {
  if (offset + 2 > data.length) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet is missing an MPI.");
  }
  const bits = (data[offset]! << 8) | data[offset + 1]!;
  if (bits === 0) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet contains an empty MPI.");
  }
  const byteLength = Math.ceil(bits / 8);
  const next = offset + 2 + byteLength;
  if (next > data.length) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet contains a truncated MPI.");
  }
  return next;
}

function skipOid(data: Uint8Array, offset: number): number {
  if (offset >= data.length) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet is missing a curve OID.");
  }
  const length = data[offset]!;
  if (length === 0) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet contains an empty curve OID.");
  }
  const next = offset + 1 + length;
  if (next > data.length) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet contains a truncated curve OID.");
  }
  return next;
}

function expectEnd(payload: Uint8Array, offset: number): void {
  if (offset !== payload.length) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet has unexpected trailing key material.");
  }
}

function skipMpis(payload: Uint8Array, count: number): void {
  let offset = 0;
  for (let i = 0; i < count; i++) offset = skipMpi(payload, offset);
  expectEnd(payload, offset);
}

/** Structural validation of the algorithm-specific public key material. */
function validateAlgorithmPayload(algorithm: number, payload: Uint8Array): void {
  switch (algorithm) {
    case 1: // RSA
    case 2: // RSA Encrypt-Only
    case 3: // RSA Sign-Only
      skipMpis(payload, 2);
      return;
    case 16: // ElGamal
      skipMpis(payload, 3);
      return;
    case 17: // DSA
      skipMpis(payload, 4);
      return;
    case 18: {
      // ECDH: OID, MPI (point), KDF parameters
      let offset = skipOid(payload, 0);
      offset = skipMpi(payload, offset);
      if (offset >= payload.length) {
        throw new OpenPgpError("invalid_key_packet", "ECDH public key is missing its KDF parameters.");
      }
      const kdfLength = payload[offset]!;
      if (kdfLength === 0 || offset + 1 + kdfLength > payload.length) {
        throw new OpenPgpError("invalid_key_packet", "ECDH public key has malformed KDF parameters.");
      }
      expectEnd(payload, offset + 1 + kdfLength);
      return;
    }
    case 19: // ECDSA
    case 22: {
      // EdDSA (legacy): OID, MPI (point)
      let offset = skipOid(payload, 0);
      offset = skipMpi(payload, offset);
      expectEnd(payload, offset);
      return;
    }
    case 25: // X25519
    case 27: // Ed25519
      if (payload.length !== 32) {
        throw new OpenPgpError("invalid_key_packet", "Modern 255-bit public key material must be 32 bytes.");
      }
      return;
    case 26: // X448
      if (payload.length !== 56) {
        throw new OpenPgpError("invalid_key_packet", "X448 public key material must be 56 bytes.");
      }
      return;
    case 28: // Ed448
      if (payload.length !== 57) {
        throw new OpenPgpError("invalid_key_packet", "Ed448 public key material must be 57 bytes.");
      }
      return;
    default: {
      const expectedLength = algorithmPublicKeyMaterialLength(algorithm);
      if (expectedLength !== null) {
        if (payload.length !== expectedLength) {
          throw new OpenPgpError(
            "invalid_key_packet",
            `${algorithmName(algorithm)} public key material must be ${expectedLength} bytes.`,
          );
        }
        return;
      }
      // Unknown or future algorithms are kept as opaque material, but must
      // still carry some public key bytes.
      if (payload.length === 0) {
        throw new OpenPgpError("invalid_key_packet", "Public key packet has no key material.");
      }
    }
  }
}

const CURVE_OID_BITS: Record<string, number> = {
  "2a8648ce3d030107": 256, // NIST P-256
  "2b81040022": 384, // NIST P-384
  "2b81040023": 521, // NIST P-521
  "2b2403030208010107": 256, // brainpoolP256r1
  "2b240303020801010b": 384, // brainpoolP384r1
  "2b240303020801010d": 512, // brainpoolP512r1
  "2b8104000a": 256, // secp256k1
  "2b06010401da470f01": 255, // Ed25519 (legacy EdDSA OID)
  "2b060104019755010501": 255, // Curve25519 (legacy ECDH OID)
};

const PQC_KEY_BITS: Record<number, number> = {
  30: 255,
  31: 448,
  32: 128,
  33: 128,
  34: 256,
  35: 255,
  36: 448,
  37: 384,
  38: 521,
  39: 384,
  40: 512,
  41: 384,
  42: 521,
  43: 384,
  44: 512,
};

function mpiKeyBits(payload: Uint8Array): number {
  return payload.length >= 2 ? (payload[0]! << 8) | payload[1]! : 0;
}

function oidKeyBits(payload: Uint8Array): number {
  if (payload.length === 0) return 0;
  const length = payload[0]!;
  if (length === 0 || 1 + length > payload.length) return 0;
  return CURVE_OID_BITS[bytesToHex(payload.subarray(1, 1 + length))] ?? 0;
}

function algorithmKeyBits(algorithm: number, payload: Uint8Array): number {
  switch (algorithm) {
    case 1: // RSA
    case 2: // RSA Encrypt-Only
    case 3: // RSA Sign-Only
    case 16: // ElGamal
    case 17: // DSA
      return mpiKeyBits(payload);
    case 18: // ECDH
    case 19: // ECDSA
    case 22: // EdDSA
      return oidKeyBits(payload);
    case 25: // X25519
    case 27: // Ed25519
      return 255;
    case 26: // X448
    case 28: // Ed448
      return 448;
    default:
      return PQC_KEY_BITS[algorithm] ?? 0;
  }
}

async function parseKeyPacket(body: Uint8Array): Promise<KeyPacketInfo> {
  if (body.length < 6) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet is shorter than its 6-byte header.");
  }
  const version = body[0]!;
  if (version !== 4 && version !== 6) {
    throw new OpenPgpError(
      "unsupported_key_version",
      `Only version 4 and version 6 OpenPGP public keys are supported (found version ${version}).`,
    );
  }
  const createdAt = readUint32BE(body, 1);
  const algorithm = body[5]!;
  if (algorithm === 0) {
    throw new OpenPgpError("invalid_key_packet", "Public key packet has an invalid algorithm identifier (0).");
  }

  if (version === 4) {
    if (body.length > 0xffff) {
      throw new OpenPgpError("invalid_key_packet", "Version 4 public key packet is too large.");
    }
    const keyPayload = body.subarray(6);
    validateAlgorithmPayload(algorithm, keyPayload);
    const keyBits = algorithmKeyBits(algorithm, keyPayload);

    // RFC 4880 §12.2: fingerprint = SHA-1(0x99 || 16-bit length || packet body)
    const hashInput = new Uint8Array(3 + body.length);
    hashInput[0] = 0x99;
    hashInput[1] = (body.length >> 8) & 0xff;
    hashInput[2] = body.length & 0xff;
    hashInput.set(body, 3);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", hashInput));
    const fingerprint = bytesToHex(digest, true);
    return {
      version,
      algorithm,
      createdAt,
      keyBits,
      fingerprint,
      keyId: fingerprint.slice(-16),
    };
  }

  if (body.length < 10) {
    throw new OpenPgpError("invalid_key_packet", "Version 6 public key packet is shorter than its 10-byte header.");
  }
  const materialLength = readUint32BE(body, 6);
  if (materialLength !== body.length - 10) {
    throw new OpenPgpError("invalid_key_packet", "Version 6 public key material length does not match the packet.");
  }
  const keyPayload = body.subarray(10);
  validateAlgorithmPayload(algorithm, keyPayload);
  const keyBits = algorithmKeyBits(algorithm, keyPayload);

  // RFC 9580 §5.5.4: v6 fingerprint = SHA-256(0x9B || 32-bit length || packet body)
  const hashInput = new Uint8Array(5 + body.length);
  hashInput[0] = 0x9b;
  hashInput[1] = (body.length >>> 24) & 0xff;
  hashInput[2] = (body.length >>> 16) & 0xff;
  hashInput[3] = (body.length >>> 8) & 0xff;
  hashInput[4] = body.length & 0xff;
  hashInput.set(body, 5);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", hashInput));
  const fingerprint = bytesToHex(digest, true);
  return {
    version,
    algorithm,
    createdAt,
    keyBits,
    fingerprint,
    keyId: fingerprint.slice(0, 16),
  };
}

const EMAIL_LOCAL_INVALID = /[\s\u0000-\u001f\u007f<>()@,;:"\[\]\\]/;
const DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidEmailLocal(local: string): boolean {
  if (local.length === 0 || local.length > 64) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  return !EMAIL_LOCAL_INVALID.test(local);
}

function isValidEmailDomain(domain: string): boolean {
  if (domain.length === 0 || domain.length > 253) return false;
  const labels = domain.split(".");
  if (labels.length === 0 || labels.length > 127) return false;
  return labels.every((label) => DOMAIN_LABEL_PATTERN.test(label));
}

/** Normalizes a candidate User ID email address, or returns null when invalid. */
export function normalizeEmail(candidate: string): string | null {
  const email = candidate.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (/[\u0000-\u001f\u007f]/.test(email)) return null;
  const at = email.lastIndexOf("@");
  if (at <= 0 || at !== email.indexOf("@")) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!isValidEmailLocal(local) || !isValidEmailDomain(domain)) return null;
  return email;
}

/** Parses display name and email out of an OpenPGP User ID string. */
export function parseUserId(uid: string): ParsedUid {
  const trimmed = uid.trim();
  const angle = /^([\s\S]*?)<([^<>]*)>\s*$/.exec(trimmed);
  if (angle) {
    const before = angle[1]!.trim();
    return {
      uid,
      name: before.length > 0 ? before : null,
      email: normalizeEmail(angle[2] ?? ""),
    };
  }
  const bareEmail = normalizeEmail(trimmed);
  if (bareEmail !== null) {
    return { uid, name: null, email: bareEmail };
  }
  return { uid, name: trimmed.length > 0 ? trimmed : null, email: null };
}

/**
 * Validates and parses an OpenPGP public key in ASCII-armored or binary form.
 * Rejects secret keys, malformed packet streams, unsupported packets, and
 * keys larger than the configured limit.
 */
export async function parsePublicKey(
  input: string | Uint8Array,
  options: ParsePublicKeyOptions = {},
): Promise<ParsedPublicKey> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_KEY_BYTES;
  const maxArmored = maxArmoredKeyBytes(maxBytes);
  let binary: Uint8Array;

  if (typeof input === "string") {
    if (input.trim().length === 0) {
      throw new OpenPgpError("empty", "The key input is empty.");
    }
    if (utf8ByteLength(input) > maxArmored) {
      throw new OpenPgpError("key_too_large", `Public keys are limited to ${maxBytes} bytes.`);
    }
    binary = decodeArmor(input);
    if (binary.length > maxBytes) {
      throw new OpenPgpError("key_too_large", `Public keys are limited to ${maxBytes} bytes.`);
    }
  } else {
    if (input.length === 0) {
      throw new OpenPgpError("empty", "The key input is empty.");
    }
    if (looksLikeArmor(input)) {
      if (input.length > maxArmored) {
        throw new OpenPgpError("key_too_large", `Public keys are limited to ${maxBytes} bytes.`);
      }
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(input);
      } catch {
        throw new OpenPgpError("invalid_armor", "Armored key input is not valid UTF-8.");
      }
      binary = decodeArmor(text);
      if (binary.length > maxBytes) {
        throw new OpenPgpError("key_too_large", `Public keys are limited to ${maxBytes} bytes.`);
      }
    } else {
      if (input.length > maxBytes) {
        throw new OpenPgpError("key_too_large", `Public keys are limited to ${maxBytes} bytes.`);
      }
      if ((input[0]! & 0x80) === 0) {
        throw new OpenPgpError(
          "not_openpgp",
          "Input is not an OpenPGP public key (expected ASCII armor or binary packet stream).",
        );
      }
      binary = input;
    }
  }

  const packets = parsePackets(binary);
  if (packets.length === 0) {
    throw new OpenPgpError("no_public_key", "No OpenPGP packets were found.");
  }
  for (const packet of packets) {
    if (!ALLOWED_TAGS.has(packet.tag)) {
      throw new OpenPgpError(
        "unsupported_packet",
        `Unsupported OpenPGP packet tag ${packet.tag} in a public key block.`,
      );
    }
  }
  if (packets[0]!.tag !== TAG_PUBLIC_KEY) {
    if (packets.some((packet) => packet.tag === TAG_PUBLIC_KEY)) {
      throw new OpenPgpError("invalid_packet_order", "The public key packet must come first in the block.");
    }
    throw new OpenPgpError("no_public_key", "No public key packet was found in the block.");
  }

  let primary: KeyPacketInfo | null = null;
  let subkeyCount = 0;
  let uidPackets = 0;
  const uids: ParsedUid[] = [];
  const seenUids = new Set<string>();
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  for (const packet of packets) {
    if (packet.tag === TAG_PUBLIC_KEY) {
      if (primary !== null) {
        throw new OpenPgpError("invalid_packet_order", "A public key block may contain only one primary key.");
      }
      primary = await parseKeyPacket(packet.body);
    } else if (packet.tag === TAG_PUBLIC_SUBKEY) {
      await parseKeyPacket(packet.body);
      subkeyCount++;
    } else if (packet.tag === TAG_USER_ID) {
      uidPackets++;
      if (uidPackets > MAX_UIDS) {
        throw new OpenPgpError("invalid_uid", "Key block contains too many User ID packets.");
      }
      if (packet.body.length === 0) {
        throw new OpenPgpError("invalid_uid", "A User ID packet is empty.");
      }
      if (packet.body.length > MAX_UID_BYTES) {
        throw new OpenPgpError("invalid_uid", "A User ID packet is too large.");
      }
      let uid: string;
      try {
        uid = utf8.decode(packet.body);
      } catch {
        throw new OpenPgpError("invalid_uid", "A User ID packet is not valid UTF-8.");
      }
      if (uid.includes("\u0000")) {
        throw new OpenPgpError("invalid_uid", "A User ID packet contains a NUL byte.");
      }
      if (/[\u0001-\u001f\u007f]/.test(uid)) {
        throw new OpenPgpError("invalid_uid", "A User ID packet contains a control character.");
      }
      if (!seenUids.has(uid)) {
        seenUids.add(uid);
        uids.push(parseUserId(uid));
      }
    }
  }

  if (primary === null) {
    throw new OpenPgpError("no_public_key", "No public key packet was found in the block.");
  }
  return {
    fingerprint: primary.fingerprint,
    keyId: primary.keyId,
    version: primary.version,
    algorithm: primary.algorithm,
    createdAt: primary.createdAt,
    keyBits: primary.keyBits,
    uids,
    subkeyCount,
    binary,
  };
}

/** Returns the ASCII-armored public key block for binary key material. */
export function armorPublicKey(binary: Uint8Array): string {
  return encodeArmor(binary);
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
