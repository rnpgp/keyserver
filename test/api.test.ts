import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeArmor, encodeArmor } from "../src/opengp";
import { toArrayBuffer } from "../src/opengp/bytes";
import {
  ALICE_FP,
  ALICE_KEY_ID,
  BASIL_FP,
  RecordingEmailBinding,
  createHarness,
  jsonInit,
  readFixture,
  uploadAlice,
  uploadArmoredInit,
  uploadBinaryInit,
  verifyWithToken,
  type TestHarness,
  type UploadBody,
} from "./helpers";
import { ascii, buildSyntheticKey, concat, newPacket } from "./keybuilder";

describe("health and stats", () => {
  it("reports health with the default and configured service name", async () => {
    const harness = createHarness({ without: ["SERVICE_NAME"] });
    const { response, body } = await harness.json<{ status: string; service: string }>("/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(body).toEqual({ status: "ok", service: "keys.rnpgp.org" });

    const custom = createHarness({ env: { SERVICE_NAME: "keys.example.test" } });
    const customBody = await custom.json<{ service: string }>("/api/health");
    expect(customBody.body.service).toBe("keys.example.test");
  });

  it("reports zero counts on a fresh database and updates after upload and verification", async () => {
    const harness = createHarness();
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 0, verified_uids: 0 });
    const upload = await uploadAlice(harness);
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 0 });
    await verifyWithToken(harness, upload.verification_token!);
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 1 });
  });
});

describe("upload API", () => {
  it("accepts an armored key as text/plain and returns dev verification details", async () => {
    const harness = createHarness();
    const { response, body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc"), "text/plain; charset=utf-8"),
    );
    expect(response.status).toBe(201);
    expect(body.created).toBe(true);
    expect(body.status).toBe("created");
    expect(body.fingerprint).toBe(ALICE_FP);
    expect(body.key_id).toBe(ALICE_KEY_ID);
    expect(body.version).toBe(4);
    expect(body.algorithm).toBe(22);
    expect(body.created_at).toBe(1577369391);
    expect(body.uids).toEqual([
      { uid: "Alice <alice@rnp>", name: "Alice", email: "alice@rnp", verified: false, primary: true },
    ]);
    expect(body.downloads).toEqual({
      asc: `/keys/${ALICE_FP}.asc`,
      gpg: `/keys/${ALICE_FP}.gpg`,
    });
    expect(body.url).toBe(`/keys/${ALICE_FP}`);
    expect(body.verification).toEqual({
      required: true,
      emails: ["alice@rnp"],
      challenges: 1,
      mail: "unconfigured",
      mail_available: false,
      sent: 0,
      failed: 0,
      dev_tokens: true,
    });
    expect(body.verification_token).toMatch(/^[0-9a-f]{64}$/);
    expect(body.verification_url).toBe(`https://keys.example/verify?token=${body.verification_token}`);
    expect(body.verifications).toEqual([
      { email: "alice@rnp", token: body.verification_token, url: body.verification_url },
    ]);

    // Only a SHA-256 hash is stored, never the raw token.
    const rows = harness.query<{ token_hash: string; email: string }>(
      "SELECT token_hash, email FROM verification_challenges",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toBe(
      createHash("sha256").update(body.verification_token!).digest("hex"),
    );
    expect(rows[0]!.token_hash).not.toBe(body.verification_token);
  });

  it("accepts JSON, application/pgp-keys, and binary application/octet-stream uploads", async () => {
    const armored = readFixture("alice-pub.asc");
    const binary = decodeArmor(armored);

    const jsonHarness = createHarness();
    const jsonUpload = await jsonHarness.json<UploadBody>(
      "/api/keys",
      jsonInit({ key: armored }),
    );
    expect(jsonUpload.response.status).toBe(201);
    expect(jsonUpload.body.fingerprint).toBe(ALICE_FP);

    const pgpHarness = createHarness();
    const pgpUpload = await pgpHarness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(armored, "application/pgp-keys"),
    );
    expect(pgpUpload.response.status).toBe(201);
    expect(pgpUpload.body.fingerprint).toBe(ALICE_FP);

    const binaryHarness = createHarness();
    const binaryUpload = await binaryHarness.json<UploadBody>(
      "/api/keys",
      uploadBinaryInit(binary),
    );
    expect(binaryUpload.response.status).toBe(201);
    expect(binaryUpload.body.fingerprint).toBe(ALICE_FP);

    // Binary bytes sent with application/pgp-keys also work.
    const pgpBinaryHarness = createHarness();
    const pgpBinary = await pgpBinaryHarness.json<UploadBody>("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/pgp-keys" },
      body: toArrayBuffer(binary),
    });
    expect(pgpBinary.response.status).toBe(201);
  });

  it("treats a duplicate upload as an update and preserves verification state", async () => {
    const harness = createHarness();
    const first = await uploadAlice(harness);
    const verify = await verifyWithToken(harness, first.verification_token!);
    expect(verify.response.status).toBe(200);

    const second = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(second.response.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.status).toBe("existing");
    expect(second.body.uids).toEqual([
      { uid: "Alice <alice@rnp>", name: "Alice", email: "alice@rnp", verified: true, primary: true },
    ]);
    expect(second.body.verification.required).toBe(false);
    expect(second.body.verification.challenges).toBe(0);
    expect(second.body.verification.mail).toBe("not_needed");
    expect(second.body.verification_token).toBeUndefined();

    expect(harness.query("SELECT * FROM keys")).toHaveLength(1);
    expect(harness.query("SELECT * FROM uids")).toHaveLength(1);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 1 });
    const search = await harness.json<{ count: number }>("/api/keys/search?q=alice@rnp");
    expect(search.body.count).toBe(1);
  });

  it("creates one challenge per distinct email and one row per User ID", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({
      createdAt: 1710000001,
      uid: "First Person <first@example.org>",
      extraPackets: [
        newPacket(13, ascii("First Person <first@example.org>")),
        newPacket(13, ascii("First Alias <FIRST@example.org>")),
        newPacket(13, ascii("First Unaddressed")),
      ],
    });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.response.status).toBe(201);
    expect(upload.body.uids).toHaveLength(3);
    expect(upload.body.uids[0]!.primary).toBe(true);
    expect(upload.body.uids[1]!.primary).toBe(false);
    expect(upload.body.verification.challenges).toBe(1);
    expect(upload.body.verification.emails).toEqual(["first@example.org"]);
    expect(upload.body.verifications).toHaveLength(1);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);
    expect(harness.query("SELECT * FROM uids WHERE fingerprint = ?", key.fingerprint)).toHaveLength(3);
  });

  it("rejects unsupported content types, malformed bodies, and invalid keys", async () => {
    const harness = createHarness();

    const unsupported = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: "x",
    });
    expect(unsupported.status).toBe(415);
    expect((await unsupported.json()).error).toBe("unsupported_media_type");

    const noType = await harness.fetch("/api/keys", { method: "POST", body: new Uint8Array([1, 2, 3]) });
    expect(noType.status).toBe(415);

    const badJson = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error).toBe("invalid_request");

    const missingKey = await harness.json("/api/keys", jsonInit({ other: "value" }));
    expect(missingKey.response.status).toBe(400);
    expect(missingKey.body.error).toBe("invalid_request");

    const nonStringKey = await harness.json("/api/keys", jsonInit({ key: 42 }));
    expect(nonStringKey.response.status).toBe(400);

    const emptyBody = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "",
    });
    expect(emptyBody.status).toBe(400);
    expect((await emptyBody.json()).error).toBe("empty");

    const garbage = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello world",
    });
    expect(garbage.status).toBe(400);
    expect((await garbage.json()).error).toBe("not_openpgp");

    const truncatedInput = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: toArrayBuffer(buildSyntheticKey({ createdAt: 1710000002 }).binary.slice(0, 4)),
    });
    expect(truncatedInput.status).toBe(400);

    // A valid key followed by a secret-key packet anywhere is rejected.
    const key = buildSyntheticKey({ createdAt: 1710000003 });
    const withSecret = concat(key.binary, newPacket(5, concat(new Uint8Array([4]), new Uint8Array(8))));
    const secretResponse = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: toArrayBuffer(withSecret),
    });
    expect(secretResponse.status).toBe(400);
    const secretBody = await secretResponse.json();
    expect(secretBody.error).toBe("secret_key_rejected");
    expect(secretBody.message).toMatch(/secret-key/i);

    const trailing = await harness.fetch("/api/keys", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: toArrayBuffer(concat(key.binary, new Uint8Array([1, 2, 3]))),
    });
    expect(trailing.status).toBe(400);
    expect((await trailing.json()).error).toBe("trailing_garbage");

    expect(harness.query("SELECT * FROM keys")).toHaveLength(0);
  });

  it("enforces size limits for raw bodies, armored text, and configured limits", async () => {
    const harness = createHarness();

    const huge = new Uint8Array(1024 * 1024 + 1);
    huge[0] = 0xc6;
    const hugeResponse = await harness.fetch("/api/keys", uploadBinaryInit(huge));
    expect(hugeResponse.status).toBe(413);
    expect((await hugeResponse.json()).error).toBe("key_too_large");

    const overArmor = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n" + "A".repeat(1024 * 1024 * 2) + "\n-----END PGP PUBLIC KEY BLOCK-----\n";
    const overArmorResponse = await harness.fetch("/api/keys", uploadArmoredInit(overArmor));
    expect(overArmorResponse.status).toBe(413);
    const overJsonResponse = await harness.fetch("/api/keys", jsonInit({ key: overArmor }));
    expect(overJsonResponse.status).toBe(413);
    expect((await overJsonResponse.json()).error).toBe("key_too_large");

    const smallLimit = createHarness({ env: { MAX_KEY_BYTES: "1024" } });
    const largeKey = buildSyntheticKey({
      createdAt: 1710000004,
      uid: `Large ${"z".repeat(2000)} <large@example.org>`,
    });
    const limitResponse = await smallLimit.fetch("/api/keys", uploadBinaryInit(largeKey.binary));
    expect(limitResponse.status).toBe(413);
    expect((await limitResponse.json()).error).toBe("key_too_large");

    // The 218-byte Alice fixture still fits under a 1024-byte limit.
    const okResponse = await smallLimit.fetch(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(okResponse.status).toBe(201);
  });

  it("does not leak tokens when dev tokens are disabled and reports mail unavailable", async () => {
    const harness = createHarness({ without: ["ALLOW_DEV_TOKENS"] });
    const { response, body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(response.status).toBe(201);
    expect(body.verification).toMatchObject({
      required: true,
      emails: ["alice@rnp"],
      challenges: 1,
      mail: "unconfigured",
      mail_available: false,
      sent: 0,
      failed: 0,
      dev_tokens: false,
    });
    expect(body.verification_token).toBeUndefined();
    expect(body.verification_url).toBeUndefined();
    expect(body.verifications).toBeUndefined();
    const raw = JSON.stringify(body);
    const stored = harness.query<{ token_hash: string }>("SELECT token_hash FROM verification_challenges");
    expect(stored).toHaveLength(1);
    expect(raw).not.toContain(stored[0]!.token_hash);
  });

  it("sends verification mail through the EMAIL binding without returning tokens", async () => {
    const binding = new RecordingEmailBinding();
    const harness = createHarness({
      env: { EMAIL: binding, EMAIL_FROM: "verify@keys.example" },
    });
    const { response, body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(response.status).toBe(201);
    expect(body.verification).toMatchObject({
      mail: "sent",
      mail_available: true,
      sent: 1,
      failed: 0,
      dev_tokens: false,
    });
    expect(body.verification_token).toBeUndefined();
    expect(body.verifications).toBeUndefined();
    expect(binding.messages).toHaveLength(1);
    const message = binding.messages[0]!;
    expect(message.from).toBe("verify@keys.example");
    expect(message.to).toBe("alice@rnp");
    expect(message.subject).toContain("alice@rnp");
    expect(message.text).toContain(ALICE_FP);
    const match = /https:\/\/keys\.example\/verify\?token=([0-9a-f]{64})/.exec(message.text ?? "");
    expect(match).not.toBeNull();
    const token = match![1]!;
    const verify = await verifyWithToken(harness, token);
    expect(verify.response.status).toBe(200);
    expect(verify.body.verified).toBe(true);
  });

  it("keeps uploads successful when mail delivery fails, without leaking tokens", async () => {
    const binding = new RecordingEmailBinding();
    binding.shouldFail = true;
    const harness = createHarness({
      env: { EMAIL: binding, EMAIL_FROM: "verify@keys.example" },
    });
    const { response, body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(response.status).toBe(201);
    expect(body.verification).toMatchObject({
      mail: "failed",
      mail_available: true,
      sent: 0,
      failed: 1,
      dev_tokens: false,
    });
    expect(body.verification_token).toBeUndefined();
    // A challenge whose mail failed is removed so a later publish retries.
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(0);
    const retry = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(retry.response.status).toBe(200);
    expect(retry.body.verification).toMatchObject({ challenges: 1, sent: 0, failed: 1 });
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(0);

    binding.shouldFail = false;
    const delivered = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(delivered.response.status).toBe(200);
    expect(delivered.body.verification).toMatchObject({ challenges: 1, sent: 1, failed: 0 });
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);

    // A live challenge from a delivered email is not resent on a duplicate upload.
    const duplicate = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(duplicate.response.status).toBe(200);
    expect(duplicate.body.verification).toMatchObject({ challenges: 0, sent: 0, failed: 0 });
    expect(binding.messages).toHaveLength(1);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);

    harness.exec("UPDATE verification_challenges SET expires_at = ?", 1);
    const afterExpiry = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(afterExpiry.response.status).toBe(200);
    expect(afterExpiry.body.verification).toMatchObject({ challenges: 1, sent: 1, failed: 0 });
    expect(binding.messages).toHaveLength(2);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);
  });

  it("treats an EMAIL binding without EMAIL_FROM as unconfigured and hides dev tokens", async () => {
    const binding = new RecordingEmailBinding();
    const harness = createHarness({ env: { EMAIL: binding } });
    const { body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(body.verification.mail).toBe("unconfigured");
    expect(body.verification.mail_available).toBe(false);
    expect(body.verification.dev_tokens).toBe(false);
    expect(body.verification_token).toBeUndefined();
    expect(binding.messages).toHaveLength(0);
  });
});

describe("v6 key flow", () => {
  it("uploads, verifies, searches, and serves a version 6 key", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({ version: 6, uid: "V6 User <v6@example.org>", createdAt: 1700000100, includeSubkey: true });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.response.status).toBe(201);
    expect(upload.body.fingerprint).toBe(key.fingerprint);
    expect(upload.body.key_id).toBe(key.fingerprint.slice(0, 16));
    expect(upload.body.version).toBe(6);

    const verified = await verifyWithToken(harness, upload.body.verification_token!);
    expect(verified.response.status).toBe(200);

    const search = await harness.json<{ results: Array<{ fingerprint: string; version: number }> }>(
      "/api/keys/search?q=" + encodeURIComponent(key.fingerprint.slice(0, 24)),
    );
    expect(search.response.status).toBe(200);
    expect(search.body.results.some((row) => row.fingerprint === key.fingerprint && row.version === 6)).toBe(true);

    const detail = await harness.json<{ version: number; key_id: string }>(
      `/api/keys/${key.fingerprint}`,
    );
    expect(detail.response.status).toBe(200);
    expect(detail.body.version).toBe(6);

    const download = await harness.fetch(`/keys/${key.fingerprint}.gpg`);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(key.binary);

    const page = await harness.fetch(`/keys/${key.fingerprint}`);
    const html = await page.text();
    expect(html).toContain("version 6 public key packet");
    expect(html).toContain("64 hex characters");
  });
});

describe("revocation publication", () => {
  it("stores and serves an updated key block containing a revocation signature", async () => {
    const harness = createHarness();
    const armored = readFixture("revoked-pub.asc");
    const upload = await harness.json<UploadBody>("/api/keys", uploadArmoredInit(armored));
    expect(upload.response.status).toBe(201);
    const download = await harness.fetch(`/keys/${upload.body.fingerprint}.gpg`);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(decodeArmor(armored));
  });

  it("only accepts append-only signature updates and rejects removals or new UIDs", async () => {
    const harness = createHarness();
    const base = buildSyntheticKey({
      createdAt: 1750000000,
      uid: "Update User <update@example.org>",
    });
    const first = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(base.binary));
    expect(first.response.status).toBe(201);

    const withSignature = concat(base.binary, newPacket(2, new Uint8Array([4, 0, 1, 2, 3, 4])));
    const update = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(withSignature));
    expect(update.response.status).toBe(200);
    const download = await harness.fetch(`/keys/${base.fingerprint}.gpg`);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(withSignature);

    // Dropping the added signature (for example reverting a revocation) is refused.
    const downgrade = await harness.json<Record<string, unknown>>(
      "/api/keys",
      uploadBinaryInit(base.binary),
    );
    expect(downgrade.response.status).toBe(409);
    expect(downgrade.body.error).toBe("key_update_conflict");

    // Injecting an arbitrary User ID onto an existing fingerprint is refused.
    const injected = buildSyntheticKey({
      createdAt: 1750000000,
      uid: "Update User <update@example.org>",
      extraPackets: [newPacket(13, ascii("Someone Else <victim@example.org>"))],
    });
    expect(injected.fingerprint).toBe(base.fingerprint);
    const injection = await harness.json<Record<string, unknown>>(
      "/api/keys",
      uploadBinaryInit(injected.binary),
    );
    expect(injection.response.status).toBe(409);
    expect(injection.body.error).toBe("key_update_conflict");

    // Replacing the UID removes existing packets and is refused too.
    const replaced = buildSyntheticKey({
      createdAt: 1750000000,
      uid: "Attacker <attacker@example.org>",
    });
    expect(replaced.fingerprint).toBe(base.fingerprint);
    const replace = await harness.json<Record<string, unknown>>(
      "/api/keys",
      uploadBinaryInit(replaced.binary),
    );
    expect(replace.response.status).toBe(409);

    const detail = await harness.fetch(`/keys/${base.fingerprint}.gpg`);
    expect(new Uint8Array(await detail.arrayBuffer())).toEqual(withSignature);
  });
});

describe("origin and search hardening", () => {
  it("uses PUBLIC_ORIGIN for verification links and disables dev tokens when configured", async () => {
    const binding = new RecordingEmailBinding();
    const harness = createHarness({
      env: {
        EMAIL: binding,
        EMAIL_FROM: "verify@keys.example",
        PUBLIC_ORIGIN: "https://keys.rnpgp.org/",
      },
    });
    const { response, body } = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(response.status).toBe(201);
    expect(body.verification).toMatchObject({ dev_tokens: false, challenges: 1, sent: 1 });
    expect(body.verification_token).toBeUndefined();
    expect(binding.messages).toHaveLength(1);
    expect(binding.messages[0]!.text).toContain("https://keys.rnpgp.org/verify?token=");
    expect(binding.messages[0]!.text).not.toContain("keys.example/verify");

    const devHarness = createHarness({
      env: { PUBLIC_ORIGIN: "https://keys.rnpgp.org", ALLOW_DEV_TOKENS: "true" },
    });
    const devUpload = await devHarness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(devUpload.response.status).toBe(201);
    expect(devUpload.body.verification).toMatchObject({ dev_tokens: false, challenges: 1 });
    expect(devUpload.body.verification_token).toBeUndefined();
  });

  it("searches verified non-ASCII names case-insensitively", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({
      createdAt: 1750000100,
      uid: "Élodie Ünal <Élodie@Example.org>",
    });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.response.status).toBe(201);
    await verifyWithToken(harness, upload.body.verifications![0]!.token);

    const byName = await harness.json<{ count: number; results: Array<{ fingerprint: string }> }>(
      "/api/keys/search?q=" + encodeURIComponent("élodie"),
    );
    expect(byName.response.status).toBe(200);
    expect(byName.body.count).toBe(1);
    expect(byName.body.results[0]!.fingerprint).toBe(key.fingerprint);

    const byUpper = await harness.json<{ count: number }>(
      "/api/keys/search?q=" + encodeURIComponent("ÉLODIE"),
    );
    expect(byUpper.body.count).toBe(1);
  });
});

describe("verification API", () => {
  it("verifies a UID, exposes it in search/detail, and rejects token reuse", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);

    // Before verification, nothing public exposes the unverified UID.
    const detailBefore = await harness.json<{ uids: unknown[]; fingerprint: string }>(
      `/api/keys/${ALICE_FP}`,
    );
    expect(detailBefore.response.status).toBe(200);
    expect(detailBefore.body.uids).toEqual([]);
    const detailLower = await harness.json(`/api/keys/${ALICE_FP.toLowerCase()}`);
    expect(detailLower.response.status).toBe(200);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=alice@rnp")).body.count).toBe(0);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=Alice")).body.count).toBe(0);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=73ED")).body.count).toBe(1);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=0451")).body.count).toBe(1);

    const verify = await verifyWithToken(harness, upload.verification_token!);
    expect(verify.response.status).toBe(200);
    expect(verify.body).toEqual({
      verified: true,
      email: "alice@rnp",
      fingerprint: ALICE_FP,
      key_id: ALICE_KEY_ID,
      uids: [{ uid: "Alice <alice@rnp>", name: "Alice", email: "alice@rnp" }],
      downloads: { asc: `/keys/${ALICE_FP}.asc`, gpg: `/keys/${ALICE_FP}.gpg` },
      url: `/keys/${ALICE_FP}`,
    });

    const detailAfter = await harness.json<{
      fingerprint: string;
      key_id: string;
      version: number;
      algorithm: number;
      created_at: number;
      uids: Array<Record<string, unknown>>;
      downloads: Record<string, string>;
    }>(`/api/keys/${ALICE_FP}`);
    expect(detailAfter.body.fingerprint).toBe(ALICE_FP);
    expect(detailAfter.body.key_id).toBe(ALICE_KEY_ID);
    expect(detailAfter.body.uids).toEqual([
      {
        uid: "Alice <alice@rnp>",
        name: "Alice",
        email: "alice@rnp",
        verified: true,
        primary: true,
        verified_at: expect.any(Number),
      },
    ]);

    const byEmail = await harness.json<{ query: string; mode: string; count: number; results: Array<Record<string, unknown>> }>(
      "/api/keys/search?q=ALICE%40RNP",
    );
    expect(byEmail.response.status).toBe(200);
    expect(byEmail.body.query).toBe("alice@rnp");
    expect(byEmail.body.mode).toBe("email");
    expect(byEmail.body.count).toBe(1);
    expect(byEmail.body.results[0]!.fingerprint).toBe(ALICE_FP);
    expect((byEmail.body.results[0]!.uids as Array<{ email: string }>)[0]!.email).toBe("alice@rnp");

    const byName = await harness.json<{ mode: string; count: number }>("/api/keys/search?q=lic");
    expect(byName.body.mode).toBe("name");
    expect(byName.body.count).toBe(1);

    const byFingerprint = await harness.json<{ mode: string; count: number }>("/api/keys/search?q=73edcc91");
    expect(byFingerprint.body.mode).toBe("fingerprint");
    expect(byFingerprint.body.count).toBe(1);

    const byFullFingerprint = await harness.json<{ count: number }>(
      `/api/keys/search?q=${ALICE_FP}`,
    );
    expect(byFullFingerprint.body.count).toBe(1);

    const byKeyId = await harness.json<{ mode: string; count: number }>("/api/keys/search?q=0451");
    expect(byKeyId.body.mode).toBe("fingerprint");
    expect(byKeyId.body.count).toBe(1);

    const reuse = await verifyWithToken(harness, upload.verification_token!);
    expect(reuse.response.status).toBe(400);
    expect(reuse.body.error).toBe("token_used");

    const unknown = await verifyWithToken(harness, "a".repeat(64));
    expect(unknown.response.status).toBe(404);
    expect(unknown.body.error).toBe("invalid_token");

    const malformed = await verifyWithToken(harness, "not-a-token");
    expect(malformed.response.status).toBe(400);
    expect(malformed.body.error).toBe("invalid_token");

    const missing = await harness.json("/api/verify", jsonInit({}));
    expect(missing.response.status).toBe(400);
    expect(missing.body.error).toBe("invalid_token");

    const wrongType = await harness.fetch("/api/verify", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "token",
    });
    expect(wrongType.status).toBe(415);

    const badJson = await harness.fetch("/api/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    expect(badJson.status).toBe(400);

    // Tokens are case-insensitive hex and trimmed.
    const fresh = await harness.json<UploadBody>(
      "/api/keys",
      uploadBinaryInit(decodeArmor(readFixture("basil-pub.asc"))),
    );
    const upperToken = `  ${fresh.body.verification_token!.toUpperCase()}  `;
    const upperVerify = await verifyWithToken(harness, upperToken);
    expect(upperVerify.response.status).toBe(200);
    expect(upperVerify.body.fingerprint).toBe(BASIL_FP);
  });

  it("rejects expired tokens without consuming them", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    harness.exec("UPDATE verification_challenges SET expires_at = ? WHERE email = ?", 1, "alice@rnp");
    const expired = await verifyWithToken(harness, upload.verification_token!);
    expect(expired.response.status).toBe(400);
    expect(expired.body.error).toBe("token_expired");
    const row = harness.query<{ consumed_at: number | null }>(
      "SELECT consumed_at FROM verification_challenges",
    );
    expect(row[0]!.consumed_at).toBeNull();
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 0 });

    // Re-publishing generates a fresh token that succeeds.
    const reupload = await harness.json<UploadBody>(
      "/api/keys",
      uploadArmoredInit(readFixture("alice-pub.asc")),
    );
    expect(reupload.response.status).toBe(200);
    const fresh = await verifyWithToken(harness, reupload.body.verification_token!);
    expect(fresh.response.status).toBe(200);
  });

  it("only exposes verified UIDs for keys with multiple User IDs", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({
      createdAt: 1710000010,
      uid: "First User <first@example.org>",
      extraPackets: [newPacket(13, ascii("Second User <second@example.org>"))],
    });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.response.status).toBe(201);
    expect(upload.body.verification.emails).toEqual(["first@example.org", "second@example.org"]);
    expect(upload.body.verifications).toHaveLength(2);
    const firstToken = upload.body.verifications!.find((v) => v.email === "first@example.org")!.token;
    const secondToken = upload.body.verifications!.find((v) => v.email === "second@example.org")!.token;

    const verifyFirst = await verifyWithToken(harness, firstToken);
    expect(verifyFirst.response.status).toBe(200);

    expect((await harness.json<{ count: number }>("/api/keys/search?q=second@example.org")).body.count).toBe(0);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=Second")).body.count).toBe(0);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=first@example.org")).body.count).toBe(1);

    const detail = await harness.json<{ uids: Array<{ email: string }> }>(`/api/keys/${key.fingerprint}`);
    expect(detail.body.uids.map((uid) => uid.email)).toEqual(["first@example.org"]);

    const names = await harness.json<{ results: Array<{ uids: Array<{ email: string }> }> }>(
      "/api/keys/search?q=First",
    );
    expect(names.body.results[0]!.uids.map((uid) => uid.email)).toEqual(["first@example.org"]);

    const verifySecond = await verifyWithToken(harness, secondToken);
    expect(verifySecond.response.status).toBe(200);
    const detailAfter = await harness.json<{ uids: Array<{ email: string }> }>(
      `/api/keys/${key.fingerprint}`,
    );
    expect(detailAfter.body.uids.map((uid) => uid.email)).toEqual(["first@example.org", "second@example.org"]);
  });
});

describe("search validation and escaping", () => {
  it("rejects missing, empty, long, malformed, and control-character queries", async () => {
    const harness = createHarness();
    const cases: Array<[string, string]> = [
      ["/api/keys/search", "missing_query"],
      ["/api/keys/search?q=", "missing_query"],
      ["/api/keys/search?q=%20%20", "missing_query"],
      [`/api/keys/search?q=${"a".repeat(201)}`, "invalid_query"],
      ["/api/keys/search?q=bad%20address@example.org", "invalid_query"],
      ["/api/keys/search?q=" + "a".repeat(65), "invalid_query"],
      ["/api/keys/search?q=abc%00def", "invalid_query"],
    ];
    for (const [path, code] of cases) {
      const { response, body } = await harness.json<{ error: string }>(path);
      expect(response.status, path).toBe(400);
      expect(body.error, path).toBe(code);
    }
    // Non-hex short strings fall through to name search.
    const short = await harness.json<{ count: number }>("/api/keys/search?q=ab");
    expect(short.response.status).toBe(200);
    expect(short.body.count).toBe(0);
  });

  it("escapes LIKE wildcards in name search", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({
      createdAt: 1710000020,
      uid: "Wild User <wild@example.org>",
    });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    await verifyWithToken(harness, upload.body.verification_token!);

    expect((await harness.json<{ count: number }>("/api/keys/search?q=Wild")).body.count).toBe(1);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=%25")).body.count).toBe(0);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=_")).body.count).toBe(0);
    // A literal percent sign in a verified UID is found when searched.
    const percentKey = buildSyntheticKey({
      createdAt: 1710000021,
      uid: "Hundred % User <hundred@example.org>",
    });
    const percentUpload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(percentKey.binary));
    await verifyWithToken(harness, percentUpload.body.verification_token!);
    const percentSearch = await harness.json<{ count: number }>("/api/keys/search?q=%25");
    expect(percentSearch.body.count).toBe(1);
  });

  it("caps search results at 50", async () => {
    const harness = createHarness();
    for (let i = 0; i < 52; i++) {
      const key = buildSyntheticKey({
        createdAt: 1720000000 + i,
        uid: `Batch Person ${i} <batch${i}@example.org>`,
      });
      const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
      expect(upload.response.status).toBe(201);
      const verify = await verifyWithToken(harness, upload.body.verification_token!);
      expect(verify.response.status).toBe(200);
    }
    const search = await harness.json<{ count: number; limit: number; results: unknown[] }>(
      "/api/keys/search?q=Batch",
    );
    expect(search.response.status).toBe(200);
    expect(search.body.limit).toBe(50);
    expect(search.body.count).toBe(50);
    expect(search.body.results).toHaveLength(50);
  });
});

describe("key detail errors", () => {
  it("returns 404 for unknown or invalid fingerprints", async () => {
    const harness = createHarness();
    const unknown = await harness.json(`/api/keys/${"A".repeat(40)}`);
    expect(unknown.response.status).toBe(404);
    expect(unknown.body.error).toBe("not_found");
    const invalid = await harness.json("/api/keys/not-a-fingerprint");
    expect(invalid.response.status).toBe(404);
    const tooShort = await harness.json("/api/keys/ABCD");
    expect(tooShort.response.status).toBe(404);
  });
});

describe("admin delete", () => {
  async function seedAlice(harness: TestHarness): Promise<void> {
    const upload = await uploadAlice(harness);
    await verifyWithToken(harness, upload.verification_token!);
  }

  it("requires OPS_TOKEN and deletes the key with its UIDs and challenges", async () => {
    const harness = createHarness();
    await seedAlice(harness);

    const noAuth = await harness.fetch(`/api/keys/${ALICE_FP}`, { method: "DELETE" });
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");
    expect((await harness.json(`/api/keys/${ALICE_FP}`)).response.status).toBe(200);

    const wrong = await harness.fetch(`/api/keys/${ALICE_FP}`, {
      method: "DELETE",
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(wrong.status).toBe(401);

    const wrongScheme = await harness.fetch(`/api/keys/${ALICE_FP}`, {
      method: "DELETE",
      headers: { authorization: "Basic ops-secret-token" },
    });
    expect(wrongScheme.status).toBe(401);

    const ok = await harness.json<{ deleted: boolean; fingerprint: string }>(
      `/api/keys/${ALICE_FP.toLowerCase()}`,
      { method: "DELETE", headers: { authorization: "Bearer ops-secret-token" } },
    );
    expect(ok.response.status).toBe(200);
    expect(ok.body).toEqual({ deleted: true, fingerprint: ALICE_FP });
    expect((await harness.json(`/api/keys/${ALICE_FP}`)).response.status).toBe(404);
    expect((await harness.fetch(`/keys/${ALICE_FP}.asc`)).status).toBe(404);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=alice@rnp")).body.count).toBe(0);
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 0, verified_uids: 0 });
    expect(harness.query("SELECT * FROM keys")).toHaveLength(0);
    expect(harness.query("SELECT * FROM uids")).toHaveLength(0);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(0);

    const again = await harness.json("/api/keys/" + ALICE_FP, {
      method: "DELETE",
      headers: { authorization: "Bearer ops-secret-token" },
    });
    expect(again.response.status).toBe(404);
    expect(again.body.error).toBe("not_found");

    const unknown = await harness.json(`/api/keys/${"B".repeat(40)}`, {
      method: "DELETE",
      headers: { authorization: "Bearer ops-secret-token" },
    });
    expect(unknown.response.status).toBe(404);

    const invalid = await harness.json("/api/keys/nope", {
      method: "DELETE",
      headers: { authorization: "Bearer ops-secret-token" },
    });
    expect(invalid.response.status).toBe(404);
  });

  it("fails closed when OPS_TOKEN is unset", async () => {
    const harness = createHarness({ without: ["OPS_TOKEN"] });
    await seedAlice(harness);
    const attempt = await harness.fetch(`/api/keys/${ALICE_FP}`, {
      method: "DELETE",
      headers: { authorization: "Bearer anything" },
    });
    expect(attempt.status).toBe(401);
    expect((await attempt.json()).error).toBe("unauthorized");
    expect((await harness.fetch(`/api/keys/${ALICE_FP}`, { method: "DELETE" })).status).toBe(401);
    expect((await harness.json(`/api/keys/${ALICE_FP}`)).response.status).toBe(200);
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 1 });
  });

  it("deletes keys that are still unverified along with pending challenges", async () => {
    const harness = createHarness();
    await uploadAlice(harness);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(1);
    const ok = await harness.fetch(`/api/keys/${ALICE_FP}`, {
      method: "DELETE",
      headers: { authorization: "Bearer ops-secret-token" },
    });
    expect(ok.status).toBe(200);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(0);
  });
});

describe("headers and routing edge cases", () => {
  it("applies security headers to API errors and rejects unsupported methods", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/api/keys/search?q=");
    expect(response.status).toBe(400);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect((await response.json()).error).toBe("missing_query");

    const wrongMethod = await harness.fetch("/api/health", { method: "POST" });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toContain("GET");
    expect((await wrongMethod.json()).error).toBe("method_not_allowed");

    const unknownApi = await harness.fetch("/api/does-not-exist");
    expect(unknownApi.status).toBe(404);
    expect((await unknownApi.json()).error).toBe("not_found");
  });

  it("uploads an armor-encoded synthetic key with a hostile UID", async () => {
    const harness = createHarness();
    const key = buildSyntheticKey({
      createdAt: 1730000000,
      uid: `"><script>alert(1)</script> <hostile@example.org>`,
    });
    const upload = await harness.json<UploadBody>("/api/keys", uploadBinaryInit(key.binary));
    expect(upload.response.status).toBe(201);
    const armoredUpload = await harness.json<UploadBody>("/api/keys", jsonInit({ key: encodeArmor(key.binary) }));
    expect(armoredUpload.response.status).toBe(200);
    expect(armoredUpload.body.uids[0]!.uid).toContain("<script>");
    expect(upload.body.verification_token).toMatch(/^[0-9a-f]{64}$/);
  });
});
