import { describe, expect, it } from "vitest";
import { decodeArmor, parsePublicKey } from "../src/opengp";
import {
  ALICE_FP,
  createHarness,
  readFixture,
  uploadAlice,
  uploadBinaryInit,
  verifyWithToken,
} from "./helpers";
import { buildSyntheticKey } from "./keybuilder";

describe("key downloads", () => {
  it("serves the armor and binary key with exact bytes and headers", async () => {
    const harness = createHarness();
    const original = readFixture("alice-pub.asc");
    const binary = decodeArmor(original);
    const upload = await uploadAlice(harness);
    expect(upload.fingerprint).toBe(ALICE_FP);

    const asc = await harness.fetch(`/keys/${ALICE_FP}.asc`);
    expect(asc.status).toBe(200);
    expect(asc.headers.get("content-type")).toBe("application/pgp-keys");
    expect(asc.headers.get("content-disposition")).toContain(`${ALICE_FP}.asc`);
    expect(asc.headers.get("cache-control")).toContain("public");
    const etag = asc.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    const ascText = await asc.text();
    expect(decodeArmor(ascText)).toEqual(binary);
    const parsedAsc = await parsePublicKey(ascText);
    expect(parsedAsc.fingerprint).toBe(ALICE_FP);

    const gpg = await harness.fetch(`/keys/${ALICE_FP}.gpg`);
    expect(gpg.status).toBe(200);
    expect(gpg.headers.get("content-type")).toBe("application/octet-stream");
    expect(gpg.headers.get("content-disposition")).toContain(`${ALICE_FP}.gpg`);
    expect(gpg.headers.get("etag")).toBe(etag);
    const gpgBytes = new Uint8Array(await gpg.arrayBuffer());
    expect(gpgBytes).toEqual(binary);
    expect(gpgBytes.length).toBe(218);

    // Fingerprint matching is case-insensitive.
    const lower = await harness.fetch(`/keys/${ALICE_FP.toLowerCase()}.asc`);
    expect(lower.status).toBe(200);
    expect(decodeArmor(await lower.text())).toEqual(binary);
  });

  it("supports ETag revalidation with If-None-Match", async () => {
    const harness = createHarness();
    await uploadAlice(harness);
    const first = await harness.fetch(`/keys/${ALICE_FP}.asc`);
    const etag = first.headers.get("etag")!;

    const notModified = await harness.fetch(`/keys/${ALICE_FP}.asc`, {
      headers: { "if-none-match": etag },
    });
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe("");
    expect(notModified.headers.get("etag")).toBe(etag);

    const weak = await harness.fetch(`/keys/${ALICE_FP}.gpg`, {
      headers: { "if-none-match": `W/${etag}` },
    });
    expect(weak.status).toBe(304);

    const list = await harness.fetch(`/keys/${ALICE_FP}.asc`, {
      headers: { "if-none-match": `"other", ${etag}` },
    });
    expect(list.status).toBe(304);

    const star = await harness.fetch(`/keys/${ALICE_FP}.gpg`, {
      headers: { "if-none-match": "*" },
    });
    expect(star.status).toBe(304);

    const mismatch = await harness.fetch(`/keys/${ALICE_FP}.asc`, {
      headers: { "if-none-match": '"different"' },
    });
    expect(mismatch.status).toBe(200);
    expect((await mismatch.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("supports HEAD without a body", async () => {
    const harness = createHarness();
    await uploadAlice(harness);
    for (const suffix of ["asc", "gpg"]) {
      const head = await harness.fetch(`/keys/${ALICE_FP}.${suffix}`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-type")).toBe(
        suffix === "asc" ? "application/pgp-keys" : "application/octet-stream",
      );
      expect(head.headers.get("etag")).toMatch(/^"[0-9a-f]{64}"$/);
      expect(await head.text()).toBe("");
    }
    const head = await harness.fetch(`/keys/${ALICE_FP}.asc`, { method: "HEAD" });
    const conditional = await harness.fetch(`/keys/${ALICE_FP}.asc`, {
      method: "HEAD",
      headers: { "if-none-match": head.headers.get("etag")! },
    });
    expect(conditional.status).toBe(304);
    expect(await conditional.text()).toBe("");
  });

  it("serves unverified keys and exact bytes for synthetic binary uploads", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({ createdAt: 1730000100, uid: "Binary Only <binary@example.org>" });
    const upload = await harness.fetch("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.status).toBe(201);
    const gpg = await harness.fetch(`/keys/${key.fingerprint}.gpg`);
    expect(gpg.status).toBe(200);
    const bytes = new Uint8Array(await gpg.arrayBuffer());
    expect(bytes).toEqual(key.binary);

    const asc = await harness.fetch(`/keys/${key.fingerprint}.asc`);
    expect(asc.status).toBe(200);
    expect(decodeArmor(await asc.text())).toEqual(key.binary);
  });

  it("returns a styled 404 for unknown or invalid fingerprints", async () => {
    const harness = createHarness();
    await uploadAlice(harness);
    const unknown = await harness.fetch(`/keys/${"A".repeat(40)}.asc`);
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("content-type")).toContain("text/html");
    expect(await unknown.text()).toContain("Not in the register.");

    const invalid = await harness.fetch("/keys/not-a-fingerprint.gpg");
    expect(invalid.status).toBe(404);

    const invalidChars = await harness.fetch("/keys/ZZZZZZZZ.asc");
    expect(invalidChars.status).toBe(404);

    const headUnknown = await harness.fetch(`/keys/${"B".repeat(40)}.asc`, { method: "HEAD" });
    expect(headUnknown.status).toBe(404);
    expect(await headUnknown.text()).toBe("");
  });

  it("keeps downloads available after verification and unchanged by it", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    const before = await harness.fetch(`/keys/${ALICE_FP}.asc`);
    const etagBefore = before.headers.get("etag");
    await verifyWithToken(harness, upload.verification_token!);
    const after = await harness.fetch(`/keys/${ALICE_FP}.asc`);
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).toBe(etagBefore);
  });
});
