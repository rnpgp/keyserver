import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decodeArmor } from "../src/opengp";
import {
  ALICE_FP,
  ORIGIN,
  RecordingEmailBinding,
  createHarness,
  jsonInit,
  verifyFormInit,
  readFixture,
} from "./helpers";

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

function expectSecurityHeaders(response: Response, label: string): void {
  expect(response.headers.get("content-security-policy"), `${label} CSP`).toBe(EXPECTED_CSP);
  expect(response.headers.get("x-content-type-options"), `${label} nosniff`).toBe("nosniff");
  expect(response.headers.get("x-frame-options"), `${label} frame`).toBe("DENY");
  expect(response.headers.get("referrer-policy"), `${label} referrer`).toBe("no-referrer");
  expect(response.headers.get("cross-origin-opener-policy"), `${label} coop`).toBe("same-origin");
  expect(response.headers.get("cross-origin-resource-policy"), `${label} corp`).toBe("same-origin");
  expect(response.headers.get("x-permitted-cross-domain-policies"), `${label} xpcdp`).toBe("none");
}

describe("end-to-end workflow", () => {
  it("walks upload → email challenge → verify → search → download → revoke through real migrations", async () => {
    const mail = new RecordingEmailBinding();
    const harness = createHarness({
      env: { EMAIL: mail, EMAIL_FROM: "keys@example.org" },
      without: ["ALLOW_DEV_TOKENS"],
    });
    const armored = readFixture("alice-pub.asc");
    const binary = decodeArmor(armored);

    // 1. Upload with real mail configured: token is emailed, never returned.
    const upload = await harness.json<Record<string, unknown>>(
      "/api/keys",
      jsonInit({ key: armored }),
    );
    expect(upload.response.status).toBe(201);
    expectSecurityHeaders(upload.response, "upload");
    expect(upload.response.headers.get("cache-control")).toBe("no-store");
    expect(upload.body.fingerprint).toBe(ALICE_FP);
    expect(upload.body.verification_token).toBeUndefined();
    expect((upload.body.verification as Record<string, unknown>).mail).toBe("sent");
    expect(mail.messages).toHaveLength(1);
    const message = mail.messages[0]!;
    expect(message.from).toBe("keys@example.org");
    expect(message.to).toBe("alice@rnp");
    const tokenMatch = new RegExp(`${ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/verify\\?token=([0-9a-f]{64})`).exec(
      message.text ?? "",
    );
    expect(tokenMatch).not.toBeNull();
    const token = tokenMatch![1]!;

    // Stored challenge uses only the SHA-256 hash and a 24-hour expiry.
    const challenge = harness.query<{ token_hash: string; expires_at: number; created_at: number; consumed_at: number | null }>(
      "SELECT token_hash, expires_at, created_at, consumed_at FROM verification_challenges",
    )[0]!;
    expect(challenge.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(challenge.expires_at - challenge.created_at).toBe(24 * 60 * 60);
    expect(challenge.consumed_at).toBeNull();

    // Before verification, public surfaces hide the address.
    const preSearch = await harness.json<{ count: number }>("/api/keys/search?q=alice@rnp");
    expect(preSearch.body.count).toBe(0);
    const prePage = await harness.fetch(`/keys/${ALICE_FP}`);
    expect(prePage.status).toBe(200);
    expectSecurityHeaders(prePage, "key page unverified");
    expect(await prePage.text()).not.toContain("Alice &lt;alice@rnp&gt;");

    // 2. Open the link (GET shows a confirmation form, does not consume),
    // then submit the form (POST consumes the one-time token).
    const confirmPage = await harness.fetch(`/verify?token=${token}`);
    expect(confirmPage.status).toBe(200);
    expectSecurityHeaders(confirmPage, "verify page");
    expect(confirmPage.headers.get("cache-control")).toBe("no-store");
    const confirmHtml = await confirmPage.text();
    expect(confirmHtml).toContain("Confirm this email address?");
    const verifyPage = await harness.fetch("/verify", verifyFormInit(token));
    expect(verifyPage.status).toBe(200);
    expectSecurityHeaders(verifyPage, "verify result page");
    expect(verifyPage.headers.get("cache-control")).toBe("no-store");
    const verifyHtml = await verifyPage.text();
    expect(verifyHtml).toContain("Address verified.");
    expect(verifyHtml).toContain("Alice &lt;alice@rnp&gt;");
    expect(verifyHtml).toContain("Verified address");
    expect(verifyHtml).toContain(`/keys/${ALICE_FP}.asc`);
    expect(verifyHtml).not.toContain("<script>alert");

    // Reusing the token is rejected; the JSON endpoint agrees.
    const secondOpen = await harness.fetch("/verify", verifyFormInit(token));
    expect(secondOpen.status).toBe(400);
    expect(await secondOpen.text()).toContain("This link was already used.");
    const apiReuse = await harness.json("/api/verify", jsonInit({ token }));
    expect(apiReuse.response.status).toBe(400);
    expect(apiReuse.body.error).toBe("token_used");

    // 3. Verified address now appears in API search, HTML search, detail, and stats.
    const search = await harness.json<{
      count: number;
      results: Array<{ fingerprint: string; key_id: string; uids: Array<{ email: string; verified: boolean }> }>;
    }>("/api/keys/search?q=alice@rnp");
    expect(search.response.status).toBe(200);
    expectSecurityHeaders(search.response, "search api");
    expect(search.response.headers.get("cache-control")).toBe("no-store");
    expect(search.body.count).toBe(1);
    expect(search.body.results[0]!.fingerprint).toBe(ALICE_FP);
    expect(search.body.results[0]!.uids[0]).toMatchObject({ email: "alice@rnp", verified: true });

    const searchPage = await harness.fetch("/search?q=alice%40rnp");
    expect(searchPage.status).toBe(200);
    expectSecurityHeaders(searchPage, "search page");
    const searchHtml = await searchPage.text();
    expect(searchHtml).toContain(ALICE_FP);
    expect(searchHtml).toContain("Verified address");

    const detailPage = await harness.fetch(`/keys/${ALICE_FP}`);
    expect(detailPage.status).toBe(200);
    const detailHtml = await detailPage.text();
    expect(detailHtml).toContain("Alice &lt;alice@rnp&gt;");
    expect(detailHtml).toContain("Verified address");
    expect(detailHtml).toContain(`data-copy="${ALICE_FP}"`);
    expect(detailHtml).toContain(`href="/keys/${ALICE_FP}.asc"`);

    const landing = await harness.fetch("/");
    expect(landing.status).toBe(200);
    expectSecurityHeaders(landing, "landing");
    const landingHtml = await landing.text();
    expect(landingHtml).toMatch(/<dt>Keys indexed<\/dt><dd>1<\/dd>/);
    expect(landingHtml).toMatch(/<dt>Verified UIDs<\/dt><dd>1<\/dd>/);

    expect((await harness.json("/api/stats")).body).toEqual({ keys: 1, verified_uids: 1 });

    // 4. Downloads return the exact key bytes with ETag revalidation.
    const asc = await harness.fetch(`/keys/${ALICE_FP}.asc`);
    expect(asc.status).toBe(200);
    expectSecurityHeaders(asc, "asc download");
    expect(asc.headers.get("content-type")).toBe("application/pgp-keys");
    expect(decodeArmor(await asc.text())).toEqual(binary);
    const etag = asc.headers.get("etag")!;

    const gpg = await harness.fetch(`/keys/${ALICE_FP}.gpg`);
    expect(gpg.status).toBe(200);
    expect(gpg.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await gpg.arrayBuffer())).toEqual(binary);
    expect(gpg.headers.get("etag")).toBe(etag);

    const cached = await harness.fetch(`/keys/${ALICE_FP}.asc`, {
      headers: { "if-none-match": etag },
    });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");

    const head = await harness.fetch(`/keys/${ALICE_FP}.gpg`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/octet-stream");
    expect(await head.text()).toBe("");

    // 5. Operator delete: wrong token does nothing; correct token revokes everything.
    const denied = await harness.fetch(`/api/keys/${ALICE_FP}`, {
      method: "DELETE",
      headers: { authorization: "Bearer wrong" },
    });
    expect(denied.status).toBe(401);
    expectSecurityHeaders(denied, "unauthorized delete");
    expect((await harness.json(`/api/keys/${ALICE_FP}`)).response.status).toBe(200);

    const deleted = await harness.json<{ deleted: boolean; fingerprint: string }>(
      `/api/keys/${ALICE_FP}`,
      { method: "DELETE", headers: { authorization: "Bearer ops-secret-token" } },
    );
    expect(deleted.response.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, fingerprint: ALICE_FP });
    expectSecurityHeaders(deleted.response, "delete");

    expect((await harness.fetch(`/api/keys/${ALICE_FP}`)).status).toBe(404);
    expect((await harness.fetch("/api/keys/search?q=alice@rnp")).status).toBe(200);
    expect((await harness.json<{ count: number }>("/api/keys/search?q=alice@rnp")).body.count).toBe(0);
    expect((await harness.fetch(`/keys/${ALICE_FP}.asc`)).status).toBe(404);
    expect((await harness.fetch(`/keys/${ALICE_FP}.gpg`)).status).toBe(404);
    const gonePage = await harness.fetch(`/keys/${ALICE_FP}`);
    expect(gonePage.status).toBe(404);
    expect(await gonePage.text()).toContain("Not in the register.");
    expect((await harness.json("/api/stats")).body).toEqual({ keys: 0, verified_uids: 0 });
    expect(harness.query("SELECT * FROM keys")).toHaveLength(0);
    expect(harness.query("SELECT * FROM uids")).toHaveLength(0);
    expect(harness.query("SELECT * FROM verification_challenges")).toHaveLength(0);
    const sitemapAfter = await (await harness.fetch("/sitemap.xml")).text();
    expect(sitemapAfter).not.toContain(ALICE_FP);
  });

  it("checks frontend routes and headers across the site", async () => {
    const harness = createHarness();
    const routes: Array<[string, number]> = [
      ["/", 200],
      ["/search", 200],
      ["/publish", 200],
      ["/docs", 200],
      ["/robots.txt", 200],
      ["/sitemap.xml", 200],
      ["/missing-page", 404],
    ];
    for (const [path, status] of routes) {
      const response = await harness.fetch(path);
      expect(response.status, path).toBe(status);
      expectSecurityHeaders(response, path);
    }

    const docs = await harness.fetch("/docs");
    expect(await docs.text()).toContain("Keyserver API");
    const publish = await harness.fetch("/publish");
    expect(await publish.text()).toContain("Publish your public key");

    const apiNotFound = await harness.fetch("/api/nope");
    expect(apiNotFound.status).toBe(404);
    expectSecurityHeaders(apiNotFound, "/api/nope");
    expect((await apiNotFound.json()).error).toBe("not_found");
  });
});
