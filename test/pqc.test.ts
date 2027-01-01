import { describe, expect, it } from "vitest";
import {
  algorithmIsDraft,
  algorithmName,
  algorithmPublicKeyMaterialLength,
  algorithmSource,
  isPostQuantumAlgorithm,
  parsePublicKey,
} from "../src/opengp";
import { createHarness, uploadArmoredInit, type UploadBody } from "./helpers";
import { buildSyntheticKey, concat, uint32BE } from "./keybuilder";

const PQC_NAMES: Record<number, string> = {
  30: "ML-DSA-65 + Ed25519",
  31: "ML-DSA-87 + Ed448",
  32: "SLH-DSA-SHAKE-128s",
  33: "SLH-DSA-SHAKE-128f",
  34: "SLH-DSA-SHAKE-256s",
  35: "ML-KEM-768 + X25519",
  36: "ML-KEM-1024 + X448",
  37: "ML-KEM-768 + NIST P-384",
  38: "ML-KEM-1024 + NIST P-521",
  39: "ML-KEM-768 + brainpoolP384r1",
  40: "ML-KEM-1024 + brainpoolP512r1",
  41: "ML-DSA-65 + NIST P-384",
  42: "ML-DSA-87 + NIST P-521",
  43: "ML-DSA-65 + brainpoolP384r1",
  44: "ML-DSA-87 + brainpoolP512r1",
};

function pqcKeyBody(createdAt: number, algorithm: number, payloadLength: number): Uint8Array {
  const payload = new Uint8Array(payloadLength);
  for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 31 + algorithm) & 0xff;
  return concat(
    new Uint8Array([6]),
    uint32BE(createdAt),
    new Uint8Array([algorithm]),
    uint32BE(payload.length),
    payload,
  );
}

function pqcKey(algorithm: number, payloadLength?: number) {
  const expected = algorithmPublicKeyMaterialLength(algorithm);
  if (expected === null) throw new Error(`No material length for ${algorithm}`);
  const body = pqcKeyBody(1700000000, algorithm, payloadLength ?? expected);
  return buildSyntheticKey({
    version: 6,
    keyMaterial: body,
    uid: "PQC User <pqc@example.org>",
    createdAt: 1700000000,
  });
}

describe("post-quantum algorithm metadata", () => {
  it("reports names and code-point sources for 30-44", () => {
    for (const [idText, name] of Object.entries(PQC_NAMES)) {
      const id = Number(idText);
      expect(algorithmName(id)).toBe(name);
      expect(isPostQuantumAlgorithm(id)).toBe(true);
      expect(algorithmSource(id)).toBe(id <= 36 ? "RFC 9980" : "draft-ietf-openpgp-nist-bp-comp");
      expect(algorithmIsDraft(id)).toBe(id >= 37);
      expect(algorithmPublicKeyMaterialLength(id)).toBeGreaterThan(0);
    }
  });

  it("keeps classical names and treats unknown algorithms as opaque", () => {
    expect(algorithmName(1)).toBe("RSA");
    expect(algorithmName(22)).toBe("EdDSA");
    expect(algorithmName(27)).toBe("Ed25519");
    expect(algorithmName(45)).toBe("Algorithm 45");
    expect(algorithmSource(22)).toBeNull();
    expect(algorithmSource(45)).toBeNull();
    expect(isPostQuantumAlgorithm(45)).toBe(false);
    expect(algorithmIsDraft(45)).toBe(false);
    expect(algorithmPublicKeyMaterialLength(45)).toBeNull();
  });
});

describe("post-quantum public key validation", () => {
  it("parses all supported PQC algorithms with exact public key material", async () => {
    for (const idText of Object.keys(PQC_NAMES)) {
      const id = Number(idText);
      const key = pqcKey(id);
      const parsed = await parsePublicKey(key.binary);
      expect(parsed.version).toBe(6);
      expect(parsed.algorithm).toBe(id);
      expect(parsed.fingerprint).toBe(key.fingerprint);
      expect(parsed.keyId).toBe(key.keyId);
    }
  });

  it("rejects short, long and empty PQC public key material", async () => {
    for (const idText of Object.keys(PQC_NAMES)) {
      const id = Number(idText);
      const expected = algorithmPublicKeyMaterialLength(id)!;
      for (const length of [0, expected - 1, expected + 1]) {
        const key = pqcKey(id, length);
        await expect(
          parsePublicKey(key.binary),
          `algorithm ${id} material length ${length}`,
        ).rejects.toMatchObject({ code: "invalid_key_packet" });
      }
    }
  });

  it("keeps an unknown algorithm accepted when it has opaque material", async () => {
    const body = concat(
      new Uint8Array([6]),
      uint32BE(1700000000),
      new Uint8Array([45]),
      uint32BE(3),
      new Uint8Array([0x01, 0x02, 0x03]),
    );
    const key = buildSyntheticKey({
      version: 6,
      keyMaterial: body,
      uid: "Unknown Alg <unknown@example.org>",
      createdAt: 1700000000,
    });
    const parsed = await parsePublicKey(key.binary);
    expect(parsed.algorithm).toBe(45);
    expect(parsed.fingerprint).toBe(key.fingerprint);

    await expect(parsePublicKey(buildSyntheticKey({ version: 6, algorithm: 45 }).binary)).resolves.toBeDefined();
  });

  it("uses RFC 9980 sizes for ML-KEM/ML-DSA composites and SLH-DSA", () => {
    expect(algorithmPublicKeyMaterialLength(30)).toBe(1984);
    expect(algorithmPublicKeyMaterialLength(31)).toBe(2649);
    expect(algorithmPublicKeyMaterialLength(32)).toBe(32);
    expect(algorithmPublicKeyMaterialLength(33)).toBe(32);
    expect(algorithmPublicKeyMaterialLength(34)).toBe(64);
    expect(algorithmPublicKeyMaterialLength(35)).toBe(1216);
    expect(algorithmPublicKeyMaterialLength(36)).toBe(1624);
    expect(algorithmPublicKeyMaterialLength(37)).toBe(1281);
    expect(algorithmPublicKeyMaterialLength(38)).toBe(1701);
    expect(algorithmPublicKeyMaterialLength(39)).toBe(1281);
    expect(algorithmPublicKeyMaterialLength(40)).toBe(1697);
    expect(algorithmPublicKeyMaterialLength(41)).toBe(2049);
    expect(algorithmPublicKeyMaterialLength(42)).toBe(2725);
    expect(algorithmPublicKeyMaterialLength(43)).toBe(2049);
    expect(algorithmPublicKeyMaterialLength(44)).toBe(2721);
  });
});

describe("post-quantum API and portal metadata", () => {
  it("surfaces names and draft source in upload, detail and key pages", async () => {
    const harness = createHarness();
    const rfcKey = pqcKey(30);
    const upload = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(rfcKey.armored, "text/plain"),
    );
    expect(upload.response.status).toBe(201);
    expect(upload.body.algorithm).toBe(30);
    expect(upload.body.algorithm_name).toBe("ML-DSA-65 + Ed25519");
    expect(upload.body.algorithm_source).toBe("RFC 9980");

    const detail = await harness.json<UploadBody>(`/api/keys/${rfcKey.fingerprint}`);
    expect(detail.response.status).toBe(200);
    expect(detail.body.algorithm_name).toBe("ML-DSA-65 + Ed25519");
    expect(detail.body.algorithm_source).toBe("RFC 9980");
    const page = await harness.fetch(`/keys/${rfcKey.fingerprint}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("ML-DSA-65 + Ed25519");

    const draftKey = pqcKey(37);
    const draftUpload = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(draftKey.armored, "text/plain"),
    );
    expect(draftUpload.response.status).toBe(201);
    expect(draftUpload.body.algorithm_name).toBe("ML-KEM-768 + NIST P-384");
    expect(draftUpload.body.algorithm_source).toBe("draft-ietf-openpgp-nist-bp-comp");
    const draftPage = await harness.fetch(`/keys/${draftKey.fingerprint}`);
    expect(await draftPage.text()).toContain("draft-ietf-openpgp-nist-bp-comp");
  });
});
