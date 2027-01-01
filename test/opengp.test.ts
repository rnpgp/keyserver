import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  armorPublicKey,
  Base64DecodeError,
  crc24,
  decodeArmor,
  decodeBase64,
  encodeArmor,
  encodeBase64,
  normalizeEmail,
  OpenPgpError,
  parsePackets,
  parsePublicKey,
  parseUserId,
} from "../src/opengp";
import {
  ALICE_FP,
  ALICE_KEY_ID,
  BASIL_FP,
  BASIL_KEY_ID,
  fixtureBytes,
  readFixture,
} from "./helpers";
import {
  ascii,
  buildSyntheticKey,
  concat,
  fingerprintOf,
  makePublicKeyBody,
  NEW_FORMAT,
  newPacket,
  OLD_FORMAT,
  oldPacket,
  uint16BE,
  uint32BE,
} from "./keybuilder";

async function expectOpenPgpError(promise: Promise<unknown>, code: string): Promise<OpenPgpError> {
  try {
    await promise;
  } catch (cause) {
    expect(cause).toBeInstanceOf(OpenPgpError);
    const error = cause as OpenPgpError;
    expect(error.code).toBe(code);
    return error;
  }
  throw new Error(`Expected OpenPgpError(${code}) but the call succeeded`);
}

function independentFingerprint(binary: Uint8Array): string {
  // First packet of the fixture: old-format header 0x98 (tag 6, 1-byte length).
  const first = binary[0]!;
  expect(first & 0x80).toBe(0x80);
  expect(first & 0x40).toBe(0);
  expect((first >> 2) & 0x0f).toBe(6);
  expect(first & 0x03).toBe(0);
  const bodyLength = binary[1]!;
  const body = binary.subarray(2, 2 + bodyLength);
  const hashInput = concat(new Uint8Array([0x99]), uint16BE(bodyLength), body);
  return createHash("sha1").update(hashInput).digest("hex").toUpperCase();
}

describe("OpenPGP fixtures", () => {
  it("parses the armored Alice public key", async () => {
    const armored = readFixture("alice-pub.asc");
    const parsed = await parsePublicKey(armored);
    expect(parsed.fingerprint).toBe(ALICE_FP);
    expect(parsed.keyId).toBe(ALICE_KEY_ID);
    expect(parsed.version).toBe(4);
    expect(parsed.algorithm).toBe(22);
    expect(parsed.keyBits).toBe(255);
    expect(parsed.createdAt).toBe(1577369391);
    expect(parsed.uids).toEqual([{ uid: "Alice <alice@rnp>", name: "Alice", email: "alice@rnp" }]);
    expect(parsed.subkeyCount).toBe(0);

    const decoded = decodeArmor(armored);
    expect(parsed.binary).toEqual(decoded);
    expect(decoded.length).toBe(218);
    expect(parsed.fingerprint).toBe(independentFingerprint(decoded));
    expect(parsed.fingerprint.slice(-16)).toBe(parsed.keyId);
  });

  it("parses the armored Basil public key (ECDSA)", async () => {
    const parsed = await parsePublicKey(readFixture("basil-pub.asc"));
    expect(parsed.fingerprint).toBe(BASIL_FP);
    expect(parsed.keyId).toBe(BASIL_KEY_ID);
    expect(parsed.version).toBe(4);
    expect(parsed.algorithm).toBe(19);
    expect(parsed.keyBits).toBe(256);
    expect(parsed.createdAt).toBe(1577369680);
    expect(parsed.uids).toEqual([{ uid: "Basil <basil@rnp>", name: "Basil", email: "basil@rnp" }]);
  });

  it("parses the same key from binary bytes", async () => {
    const binary = decodeArmor(readFixture("alice-pub.asc"));
    const fromBinary = await parsePublicKey(binary);
    const fromArmor = await parsePublicKey(readFixture("alice-pub.asc"));
    expect(fromBinary).toEqual(fromArmor);
  });

  it("rejects control characters in armor headers", async () => {
    const armored = readFixture("alice-pub.asc").replace(
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\n",
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\nComment: bad\u0007value\n",
    );
    await expectOpenPgpError(parsePublicKey(armored), "invalid_armor");
  });

  it("accepts CRLF armor and armor headers", async () => {
    const armored = readFixture("alice-pub.asc");
    const withHeaders = armored.replace(
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n",
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\nVersion: RNP Test\nComment: fixture\n\n",
    );
    const crlf = withHeaders.replace(/\n/g, "\r\n");
    const parsed = await parsePublicKey(crlf);
    expect(parsed.fingerprint).toBe(ALICE_FP);
  });

  it("accepts armor without a checksum line", async () => {
    const armored = readFixture("alice-pub.asc");
    const withoutChecksum = armored
      .split("\n")
      .filter((line) => !line.startsWith("="))
      .join("\n");
    const parsed = await parsePublicKey(withoutChecksum);
    expect(parsed.fingerprint).toBe(ALICE_FP);
  });

  it("accepts a UTF-8 BOM before the armor", async () => {
    const parsed = await parsePublicKey("\ufeff" + readFixture("alice-pub.asc"));
    expect(parsed.fingerprint).toBe(ALICE_FP);
  });
});

describe("v6 public keys", () => {
  it("parses the RFC 9580 v6 fixture with a SHA-256 fingerprint and high-64-bit key ID", async () => {
    const parsed = await parsePublicKey(readFixture("v6-pub.asc"));
    expect(parsed.version).toBe(6);
    expect(parsed.algorithm).toBe(27);
    expect(parsed.fingerprint).toBe(
      "CB186C4F0609A697E4D52DFA6C722B0C1F1E27C18A56708F6525EC27BAD9ACC9",
    );
    expect(parsed.keyId).toBe("CB186C4F0609A697");
    expect(parsed.subkeyCount).toBe(1);
    expect(parsed.uids).toEqual([]);
  });

  it("rejects a v6 key packet whose declared material length is wrong", async () => {
    const binary = decodeArmor(readFixture("v6-pub.asc"));
    const corrupted = new Uint8Array(binary);
    corrupted[11] = (corrupted[11]! + 1) & 0xff;
    await expectOpenPgpError(parsePublicKey(corrupted), "invalid_key_packet");
  });

  it("builds a synthetic v6 key with the high-64-bit key ID", async () => {
    const key = buildSyntheticKey({ version: 6, uid: "V6 User <v6@example.org>", createdAt: 1700000100, includeSubkey: true });
    expect(key.fingerprint).toHaveLength(64);
    const parsed = await parsePublicKey(key.binary);
    expect(parsed.version).toBe(6);
    expect(parsed.keyId).toBe(key.fingerprint.slice(0, 16));
    expect(parsed.subkeyCount).toBe(1);
  });
});

describe("revoked public keys", () => {
  it("accepts a public key block containing a revocation signature and preserves its bytes", async () => {
    const armored = readFixture("revoked-pub.asc");
    const parsed = await parsePublicKey(armored);
    expect(parsed.version).toBe(4);
    expect(parsed.binary).toEqual(decodeArmor(armored));
    expect(parsed.uids.map((uid) => uid.uid)).toEqual(["ecc-p256"]);
  });
});

describe("CRC-24 and base64", () => {
  it("matches the standard CRC-24/OpenPGP check value", () => {
    expect(crc24(ascii("123456789"))).toBe(0x21cf02);
  });

  it("round-trips base64 and rejects malformed input", () => {
    const data = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(decodeBase64(encodeBase64(data))).toEqual(data);
    expect(() => decodeBase64("abc")).toThrow(Base64DecodeError);
    expect(() => decodeBase64("ab!d")).toThrow(Base64DecodeError);
    expect(() => decodeBase64("ab=c")).toThrow(Base64DecodeError);
    expect(() => decodeBase64("====")).toThrow(Base64DecodeError);
    expect(decodeBase64("AQ==")).toEqual(new Uint8Array([1]));
    expect(() => decodeBase64("AR==")).toThrow(Base64DecodeError);
    expect(() => decodeBase64("AAB=")).toThrow(Base64DecodeError);
  });
});

describe("ASCII armor encoding and decoding", () => {
  it("encodes with CRC-24 and round-trips the fixture", async () => {
    const binary = decodeArmor(readFixture("alice-pub.asc"));
    const armored = encodeArmor(binary);
    expect(armored.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n")).toBe(true);
    expect(armored.endsWith("-----END PGP PUBLIC KEY BLOCK-----\n")).toBe(true);
    const lines = armored.split("\n").filter((line) => line.length > 0);
    const bodyLines = lines.slice(1, -2);
    expect(bodyLines.every((line) => line.length <= 64)).toBe(true);
    expect(armored).toContain("=H16D");
    expect(armorPublicKey(binary)).toBe(armored);
    const decoded = decodeArmor(armored);
    expect(decoded).toEqual(binary);
    const parsed = await parsePublicKey(armored);
    expect(parsed.fingerprint).toBe(ALICE_FP);
  });

  it("rejects a bad CRC-24 checksum", async () => {
    const armored = readFixture("alice-pub.asc").replace("=H16D", "=AAAA");
    const error = await expectOpenPgpError(parsePublicKey(armored), "armor_crc_mismatch");
    expect(error.message).toMatch(/checksum/i);
  });

  it("rejects private key armor blocks", async () => {
    const armored = readFixture("alice-pub.asc")
      .replace("BEGIN PGP PUBLIC KEY BLOCK", "BEGIN PGP PRIVATE KEY BLOCK")
      .replace("END PGP PUBLIC KEY BLOCK", "END PGP PRIVATE KEY BLOCK");
    await expectOpenPgpError(parsePublicKey(armored), "secret_key_rejected");
  });

  it("rejects other armor types", async () => {
    const armored = readFixture("alice-pub.asc")
      .replace("BEGIN PGP PUBLIC KEY BLOCK", "BEGIN PGP MESSAGE")
      .replace("END PGP PUBLIC KEY BLOCK", "END PGP MESSAGE");
    await expectOpenPgpError(parsePublicKey(armored), "unsupported_armor_type");
  });

  it("rejects malformed armor payloads and delimiters", async () => {
    const armored = readFixture("alice-pub.asc");
    const badBase64 = armored.replace(/^[A-Za-z0-9+/=]{20,}$/m, "!!!!not-base64!!!!");
    await expectOpenPgpError(parsePublicKey(badBase64), "invalid_armor");
    await expectOpenPgpError(parsePublicKey(armored.replace("-----END PGP PUBLIC KEY BLOCK-----", "")), "invalid_armor");
    await expectOpenPgpError(
      parsePublicKey(armored.replace("-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n", "-----BEGIN PGP PUBLIC KEY BLOCK-----\n")),
      "invalid_armor",
    );
    await expectOpenPgpError(parsePublicKey("not an armored key"), "invalid_armor");
    await expectOpenPgpError(parsePublicKey("   "), "empty");
  });

  it("rejects trailing text after the end delimiter", async () => {
    const armored = readFixture("alice-pub.asc") + "\nThis text should not be here.\n";
    await expectOpenPgpError(parsePublicKey(armored), "trailing_garbage");
  });
});

describe("Packet parsing", () => {
  it("parses a synthetic old-format key", async () => {
    const key = buildSyntheticKey({ format: OLD_FORMAT, createdAt: 1600000000, uid: "Old Format <old@example.org>" });
    const parsed = await parsePublicKey(key.binary);
    expect(parsed.fingerprint).toBe(key.fingerprint);
    expect(parsed.keyId).toBe(key.keyId);
    expect(parsed.version).toBe(4);
    expect(parsed.algorithm).toBe(1);
    expect(parsed.createdAt).toBe(1600000000);
    expect(parsed.uids[0]?.email).toBe("old@example.org");
  });

  it("parses a synthetic new-format key with signature and subkey packets", async () => {
    const key = buildSyntheticKey({
      format: NEW_FORMAT,
      createdAt: 1650000000,
      uid: "New Format (work) <new@example.org>",
      includeSignature: true,
      includeSubkey: true,
    });
    const parsed = await parsePublicKey(key.binary);
    expect(parsed.fingerprint).toBe(key.fingerprint);
    expect(parsed.fingerprint).toBe(fingerprintOf(key.keyBody));
    expect(parsed.subkeyCount).toBe(1);
    expect(parsed.uids).toEqual([
      { uid: "New Format (work) <new@example.org>", name: "New Format (work)", email: "new@example.org" },
    ]);
    const packets = parsePackets(key.binary);
    expect(packets.map((packet) => packet.tag)).toEqual([6, 13, 2, 14]);
  });

  it("supports new-format two-octet lengths and partial body lengths", async () => {
    const keyBody = makePublicKeyBody(1660000000);
    const longUid = ascii(`Long Name ${"x".repeat(300)} <long@example.org>`);
    const longKey = concat(newPacket(6, keyBody), newPacket(13, longUid));
    const parsedLong = await parsePublicKey(longKey);
    expect(parsedLong.uids[0]?.email).toBe("long@example.org");

    const uid = ascii("Partial User <partial@example.org>");
    const firstChunk = uid.subarray(0, 4);
    const rest = uid.subarray(4);
    const partialUidPacket = concat(new Uint8Array([0xcd, 0xe2]), firstChunk, new Uint8Array([rest.length]), rest);
    const partialKey = concat(newPacket(6, keyBody), partialUidPacket);
    const parsedPartial = await parsePublicKey(partialKey);
    expect(parsedPartial.uids[0]?.email).toBe("partial@example.org");
    expect(parsedPartial.fingerprint).toBe(parsedLong.fingerprint);
  });

  it("rejects secret-key packets (tags 5 and 7) anywhere in the stream", async () => {
    const key = buildSyntheticKey({ createdAt: 1670000001 });
    const keyPackets = parsePackets(key.binary);
    const secretAfter = concat(key.binary, newPacket(5, new Uint8Array([4, 0, 0, 0, 0])));
    await expectOpenPgpError(parsePublicKey(secretAfter), "secret_key_rejected");

    const secretSubkey = concat(
      newPacket(6, keyPackets[0]!.body),
      newPacket(7, new Uint8Array([4, 0, 0, 0, 0])),
      newPacket(13, ascii("Test <test@example.org>")),
    );
    await expectOpenPgpError(parsePublicKey(secretSubkey), "secret_key_rejected");
  });

  it("rejects unsupported packet types", async () => {
    const key = buildSyntheticKey({ createdAt: 1670000002 });
    const withLiteral = concat(key.binary, newPacket(11, ascii("literal data")));
    await expectOpenPgpError(parsePublicKey(withLiteral), "unsupported_packet");
    const withPkesk = concat(key.binary, newPacket(1, new Uint8Array([0x03, 0x01, 0x02])));
    await expectOpenPgpError(parsePublicKey(withPkesk), "unsupported_packet");
  });

  it("rejects blocks without a primary public key or in the wrong order", async () => {
    const uidOnly = newPacket(13, ascii("Nobody <nobody@example.org>"));
    await expectOpenPgpError(parsePublicKey(uidOnly), "no_public_key");
    const key = buildSyntheticKey({ createdAt: 1670000003, includeSignature: true });
    const packets = parsePackets(key.binary);
    const signatureFirst = concat(newPacket(2, packets[2]!.body), newPacket(6, packets[0]!.body), newPacket(13, packets[1]!.body));
    await expectOpenPgpError(parsePublicKey(signatureFirst), "invalid_packet_order");
    const twoKeys = concat(key.binary, newPacket(6, makePublicKeyBody(1670000004)));
    await expectOpenPgpError(parsePublicKey(twoKeys), "invalid_packet_order");
  });

  it("rejects trailing garbage, truncation, and non-OpenPGP input", async () => {
    const key = buildSyntheticKey({ createdAt: 1670000005 });
    const trailing = concat(key.binary, new Uint8Array([0x00, 0x01, 0x02]));
    await expectOpenPgpError(parsePublicKey(trailing), "trailing_garbage");
    const trailingText = concat(key.binary, ascii("garbage"));
    await expectOpenPgpError(parsePublicKey(trailingText), "trailing_garbage");
    await expectOpenPgpError(parsePublicKey(key.binary.subarray(0, key.binary.length - 3)), "truncated_packet");
    await expectOpenPgpError(parsePublicKey(new Uint8Array([0x00, 0x01, 0x02])), "not_openpgp");
    await expectOpenPgpError(parsePublicKey(new Uint8Array([0x80, 0x00])), "invalid_packet");
    await expectOpenPgpError(parsePublicKey(new Uint8Array(0)), "empty");
  });

  it("rejects malformed key packets", async () => {
    const shortKey = newPacket(6, new Uint8Array([4, 0, 0, 0]));
    await expectOpenPgpError(parsePublicKey(shortKey), "invalid_key_packet");

    const v3Body = concat(new Uint8Array([3]), uint32BE(1000), new Uint8Array([1, 0, 0]));
    await expectOpenPgpError(parsePublicKey(newPacket(6, v3Body)), "unsupported_key_version");

    const algZero = concat(new Uint8Array([4]), uint32BE(1000), new Uint8Array([0, 0]));
    await expectOpenPgpError(parsePublicKey(newPacket(6, algZero)), "invalid_key_packet");

    const truncatedMpi = concat(new Uint8Array([4]), uint32BE(1000), new Uint8Array([1, 0x01, 0x00, 0xff]));
    await expectOpenPgpError(parsePublicKey(newPacket(6, truncatedMpi)), "invalid_key_packet");

    const extraMaterial = concat(makePublicKeyBody(1000), new Uint8Array([0x00, 0x01]));
    await expectOpenPgpError(parsePublicKey(newPacket(6, extraMaterial)), "invalid_key_packet");

    const emptyEcdsa = concat(new Uint8Array([4]), uint32BE(1000), new Uint8Array([19, 0x00]));
    await expectOpenPgpError(parsePublicKey(newPacket(6, emptyEcdsa)), "invalid_key_packet");
  });

  it("rejects invalid User ID packets", async () => {
    const keyBody = makePublicKeyBody(1680000000);
    const prefix = newPacket(6, keyBody);
    await expectOpenPgpError(parsePublicKey(concat(prefix, newPacket(13, new Uint8Array(0)))), "invalid_uid");
    await expectOpenPgpError(parsePublicKey(concat(prefix, newPacket(13, new Uint8Array([0xff, 0xfe])))), "invalid_uid");
    await expectOpenPgpError(parsePublicKey(concat(prefix, newPacket(13, concat(ascii("Bad"), new Uint8Array([0]), ascii("Uid"))))), "invalid_uid");
    await expectOpenPgpError(
      parsePublicKey(concat(prefix, newPacket(13, ascii("Control\u0007Uid <ctl@example.org>")))),
      "invalid_uid",
    );
    await expectOpenPgpError(
      parsePublicKey(concat(prefix, newPacket(13, ascii("Line\nBreak <line@example.org>")))),
      "invalid_uid",
    );
    await expectOpenPgpError(
      parsePublicKey(concat(prefix, newPacket(13, new Uint8Array(1025).fill(0x41)))),
      "invalid_uid",
    );
    const manyUids = [prefix];
    for (let i = 0; i < 21; i += 1) {
      manyUids.push(newPacket(13, ascii(`User ${i} <user${i}@example.org>`)));
    }
    await expectOpenPgpError(parsePublicKey(concat(...manyUids)), "invalid_uid");
  });

  it("accepts an unknown algorithm with opaque key material", async () => {
    const keyBody = makePublicKeyBody(1680000001, 99);
    const key = concat(newPacket(6, keyBody), newPacket(13, ascii("Future <future@example.org>")));
    const parsed = await parsePublicKey(key);
    expect(parsed.algorithm).toBe(99);
    expect(parsed.fingerprint).toBe(fingerprintOf(keyBody));
  });

  it("deduplicates identical User IDs", async () => {
    const keyBody = makePublicKeyBody(1680000002);
    const uidPacket = newPacket(13, ascii("Repeat <repeat@example.org>"));
    const key = concat(newPacket(6, keyBody), uidPacket, uidPacket);
    const parsed = await parsePublicKey(key);
    expect(parsed.uids).toHaveLength(1);
  });
});

describe("Limits", () => {
  it("rejects binary keys larger than the configured limit", async () => {
    const oversized = new Uint8Array(1024 * 1024 + 1);
    oversized[0] = 0xc6;
    await expectOpenPgpError(parsePublicKey(oversized), "key_too_large");
  });

  it("rejects armored text that exceeds the armor allowance or decodes too large", async () => {
    const hugeText = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n" + "A".repeat(1024 * 1024 * 2) + "\n-----END PGP PUBLIC KEY BLOCK-----\n";
    await expectOpenPgpError(parsePublicKey(hugeText), "key_too_large");

    const binary = decodeArmor(readFixture("alice-pub.asc"));
    await expectOpenPgpError(parsePublicKey(readFixture("alice-pub.asc"), { maxBytes: 100 }), "key_too_large");
    await expectOpenPgpError(parsePublicKey(binary, { maxBytes: 100 }), "key_too_large");
  });

  it("rejects packets larger than the input without hanging", async () => {
    // New-format five-octet length claiming 4 GiB with no data.
    const bogus = new Uint8Array([0xc6, 255, 0xff, 0xff, 0xff, 0xff]);
    await expectOpenPgpError(parsePublicKey(bogus), "truncated_packet");
  });

  it("rejects partial packets that contain too many chunks", () => {
    const chunks: Uint8Array[] = [new Uint8Array([0xcd])];
    for (let i = 0; i < 4097; i += 1) {
      chunks.push(new Uint8Array([0xe0, 0x61]));
    }
    const stream = concat(...chunks);
    try {
      parsePackets(stream);
      throw new Error("Expected parsePackets to reject too many partial chunks");
    } catch (cause) {
      expect(cause).toBeInstanceOf(OpenPgpError);
      expect((cause as OpenPgpError).code).toBe("invalid_packet");
    }
  });
});

describe("User ID parsing", () => {
  it("extracts name and lowercased email", () => {
    expect(parseUserId("Alice <Alice@RNP>")).toEqual({
      uid: "Alice <Alice@RNP>",
      name: "Alice",
      email: "alice@rnp",
    });
    expect(parseUserId("Alice (Work) <alice@example.org>").name).toBe("Alice (Work)");
    expect(parseUserId("bare@Example.org")).toEqual({
      uid: "bare@Example.org",
      name: null,
      email: "bare@example.org",
    });
    expect(parseUserId("No Address")).toEqual({ uid: "No Address", name: "No Address", email: null });
    expect(parseUserId("Alice <not an email>")).toEqual({
      uid: "Alice <not an email>",
      name: "Alice",
      email: null,
    });
    expect(parseUserId("<only@example.org>")).toEqual({
      uid: "<only@example.org>",
      name: null,
      email: "only@example.org",
    });
  });

  it("normalizes and validates email candidates", () => {
    expect(normalizeEmail("  Alice@Example.ORG ")).toBe("alice@example.org");
    expect(normalizeEmail("no-at-sign")).toBeNull();
    expect(normalizeEmail("two@@example.org")).toBeNull();
    expect(normalizeEmail("space in@example.org")).toBeNull();
    expect(normalizeEmail("a@b")).toBe("a@b");
    expect(normalizeEmail("")).toBeNull();
    expect(normalizeEmail("@example.org")).toBeNull();
    expect(normalizeEmail("alice@")).toBeNull();
    expect(normalizeEmail("alice@-bad.example")).toBeNull();
    expect(normalizeEmail("alice@bad-.example")).toBeNull();
    expect(normalizeEmail("alice@bad..example")).toBeNull();
    expect(normalizeEmail(".alice@example.org")).toBeNull();
    expect(normalizeEmail("alice..bob@example.org")).toBeNull();
    expect(normalizeEmail(`${"a".repeat(65)}@example.org`)).toBeNull();
    expect(normalizeEmail("bad\u0007@example.org")).toBeNull();
    expect(normalizeEmail("bad\n@example.org")).toBeNull();
  });
});

describe("Packet helper sanity", () => {
  it("old-format header encoding matches the parser", () => {
    const packet = oldPacket(13, ascii("Old <old@example.org>"));
    expect(packet[0]).toBe(0x80 | (13 << 2));
    const parsed = parsePackets(packet);
    expect(parsed[0]?.tag).toBe(13);
    expect(new TextDecoder().decode(parsed[0]?.body)).toBe("Old <old@example.org>");
  });

  it("fixture bytes helper matches decodeArmor", () => {
    const bytes = fixtureBytes("alice-pub.asc");
    expect(new TextDecoder().decode(bytes)).toBe(readFixture("alice-pub.asc"));
  });
});
