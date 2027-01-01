import { describe, expect, it } from "vitest";
import { decodeArmor } from "../src/opengp";
import {
  ALICE_FP,
  ALICE_KEY_ID,
  createHarness,
  readFixture,
  uploadAlice,
  verifyWithToken,
} from "./helpers";

const ALICE_ARMOR = readFixture("alice-pub.asc");
const ALICE_BYTES = decodeArmor(ALICE_ARMOR);

async function expectArmoredKey(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/pgp-keys");
  const armored = await response.text();
  expect(decodeArmor(armored)).toEqual(ALICE_BYTES);
}

describe("HKP lookup endpoint", () => {
  it("serves op=get by fingerprint, key ID, and verified email", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);

    // Before verification, email lookup must not disclose the key.
    const unverified = await harness.fetch("/pks/lookup?op=get&search=alice%40rnp");
    expect(unverified.status).toBe(404);

    await verifyWithToken(harness, upload.verification_token!);

    await expectArmoredKey(
      await harness.fetch(`/pks/lookup?op=get&search=0x${ALICE_FP}`),
    );
    await expectArmoredKey(
      await harness.fetch(`/pks/lookup?op=get&search=0x${ALICE_KEY_ID}`),
    );
    await expectArmoredKey(
      await harness.fetch("/pks/lookup?op=get&search=alice%40rnp"),
    );
    await expectArmoredKey(
      await harness.fetch("/pks/lookup?op=get&search=%3Calice%40rnp%3E"),
    );

    const head = await harness.fetch(`/pks/lookup?op=get&search=0x${ALICE_FP}`, {
      method: "HEAD",
    });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/pgp-keys");
    expect(await head.text()).toBe("");
  });

  it("serves op=index in machine-readable form for verified searches", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);

    // Unverified email lookups stay hidden from the index as well.
    expect((await harness.fetch("/pks/lookup?op=index&search=alice%40rnp")).status).toBe(404);

    await verifyWithToken(harness, upload.verification_token!);

    const byFingerprint = await harness.fetch(
      `/pks/lookup?op=index&options=mr&search=0x${ALICE_FP}`,
    );
    expect(byFingerprint.status).toBe(200);
    expect(byFingerprint.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await byFingerprint.text()).toBe(
      [
        "info:1:1",
        `pub:${ALICE_KEY_ID}:22:255:1577369391::`,
        "uid:Alice%20%3Calice%40rnp%3E:1577369391::",
        "",
      ].join("\n"),
    );

    const byEmail = await harness.fetch("/pks/lookup?op=index&search=alice%40rnp");
    expect(byEmail.status).toBe(200);
    expect(await byEmail.text()).toContain(`pub:${ALICE_KEY_ID}:22:255:1577369391::`);
  });

  it("accepts HKP add uploads through the shared validation and verification flow", async () => {
    const harness = createHarness();
    const form = new URLSearchParams({ keytext: ALICE_ARMOR });
    const added = await harness.fetch("/pks/add", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    expect(added.status).toBe(200);
    expect(added.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await added.text()).toBe(
      `Key ${ALICE_FP} (${ALICE_KEY_ID}) created; verification pending for 1 email address.\n`,
    );

    // The key is stored immediately and fetchable by fingerprint; its UID stays
    // hidden from email lookup until the emailed challenge is completed.
    await expectArmoredKey(
      await harness.fetch(`/pks/lookup?op=get&search=0x${ALICE_FP}`),
    );
    expect((await harness.fetch("/pks/lookup?op=get&search=alice%40rnp")).status).toBe(404);

    // Re-uploading the same key is an accepted no-op.
    const again = await harness.fetch("/pks/add", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    expect(again.status).toBe(200);
    expect(await again.text()).toBe(
      `Key ${ALICE_FP} (${ALICE_KEY_ID}) existing; no verification pending.\n`,
    );

    const missing = await harness.fetch("/pks/add", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "keytext=",
    });
    expect(missing.status).toBe(400);

    const badType = await harness.fetch("/pks/add", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(badType.status).toBe(415);
  });

  it("rejects unsupported operations and malformed searches", async () => {
    const harness = createHarness();
    expect((await harness.fetch("/pks/lookup?op=bogus&search=alice%40rnp")).status).toBe(400);
    expect((await harness.fetch("/pks/lookup?op=get")).status).toBe(400);
    expect((await harness.fetch("/pks/lookup?op=get&search=")).status).toBe(400);
    expect((await harness.fetch("/pks/lookup?op=index")).status).toBe(400);
    expect((await harness.fetch("/pks/lookup?op=index&search=not-a-key")).status).toBe(404);
    expect((await harness.fetch("/pks/lookup?op=get&search=not-a-key")).status).toBe(404);
    expect((await harness.fetch("/pks/lookup?op=get&search=0x" + "A".repeat(65))).status).toBe(400);
  });
});

describe("VKSM read endpoints", () => {
  it("serves keys by fingerprint, key ID, and verified email", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);

    const unverified = await harness.fetch("/vks/v1/by-email/alice%40rnp");
    expect(unverified.status).toBe(404);

    await verifyWithToken(harness, upload.verification_token!);

    await expectArmoredKey(await harness.fetch(`/vks/v1/by-fingerprint/${ALICE_FP}`));
    await expectArmoredKey(await harness.fetch(`/vks/v1/by-keyid/${ALICE_KEY_ID}`));
    await expectArmoredKey(await harness.fetch("/vks/v1/by-email/alice%40rnp"));
    await expectArmoredKey(await harness.fetch("/vks/v1/by-email/ALICE%40RNP"));
  });

  it("returns 404 for malformed or unknown lookup identifiers", async () => {
    const harness = createHarness();
    expect((await harness.fetch("/vks/v1/by-fingerprint/nothex")).status).toBe(404);
    expect((await harness.fetch("/vks/v1/by-keyid/1234")).status).toBe(404);
    expect((await harness.fetch("/vks/v1/by-email/not-an-email")).status).toBe(404);
    expect((await harness.fetch("/vks/v1/by-email/no%40example.org")).status).toBe(404);
  });
});
