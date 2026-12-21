import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decodeArmor } from "../src/opengp";
import { toArrayBuffer } from "../src/opengp/bytes";
import {
  ALICE_FP,
  BASIL_FP,
  createHarness,
  readFixture,
  uploadAlice,
  uploadBinaryInit,
  verifyFormInit,
  verifyWithToken,
} from "./helpers";
import { ascii, buildSyntheticKey, concat, newPacket } from "./keybuilder";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

function assertNoInlineScriptsOrStyles(html: string): void {
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
  expect(html).not.toMatch(/\sstyle="/i);
}

function extractVerifyToken(text: string): string | null {
  const match = /verify\?token=([0-9a-f]{64})/.exec(text);
  return match ? match[1]! : null;
}

async function uploadHostileKey(harness: ReturnType<typeof createHarness>) {
  const key = buildSyntheticKey({
    createdAt: 1740000000,
    uid: `"><script>alert(1)</script> <hostile@example.org>`,
    extraPackets: [newPacket(13, ascii("Evil <script>alert(2)</script> <evil2@example.org>"))],
  });
  const upload = await harness.json<{
    fingerprint: string;
    verification_token: string;
    verifications: Array<{ email: string; token: string }>;
  }>("/api/keys", uploadBinaryInit(key.binary));
  expect(upload.response.status).toBe(201);
  for (const item of upload.body.verifications) {
    const verify = await verifyWithToken(harness, item.token);
    expect(verify.response.status).toBe(200);
  }
  return key;
}

describe("landing page", () => {
  it("renders the branded hero, Keyline Lens, live lookup, and security headers", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    );
    expect(response.headers.get("content-security-policy")).not.toContain("unsafe-inline");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    assertNoInlineScriptsOrStyles(html);
    expect(html).not.toMatch(/\son(?:click|load|error|submit|change|input|focus|blur)\s*=/i);

    // Brand and document markers.
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("<title>RNP Keys — verified OpenPGP key directory</title>");
    expect(html).toContain('name="description"');
    expect(html).toContain('<link rel="canonical" href="https://keys.example/">');
    expect(html).toContain('property="og:image" content="https://keys.example/assets/brand/og.png"');
    expect(html).toContain('rel="icon"');
    expect(html).toContain("/favicon.png");
    expect(html).toContain("/assets/brand/symbol.svg");
    expect(html).toContain("brand-wordmark");
    expect(html).toContain("/fonts/ibm-plex-sans-latin-400-normal.woff2");
    expect(html).toContain("/fonts/ibm-plex-mono-latin-400-normal.woff2");
    expect(html).toContain('href="/styles.css"');
    expect(html).toContain('src="/app.js"');
    expect(html).toContain('src="/theme.js"');
    expect(html).toContain('class="skip-link"');
    expect(html).toContain('id="main"');

    // Hero thesis, lens, live lookup register, and real workflow steps.
    expect(html).toContain('id="hero-title"');
    expect(html).toContain("A key directory built on");
    expect(html).toContain("confirmed addresses.");
    expect(html).toContain("class=\"keyline-lens");
    expect(html).toContain("KEYLINE LENS");
    expect(html).toContain("data-lookup-form");
    expect(html).toContain("data-lookup-input");
    expect(html).toContain("data-lookup-results");
    expect(html).toContain("Live register");
    expect(html).toContain("Publish, confirm, then find.");
    expect(html).toContain("Keys indexed");
    expect(html).toContain("Verified UIDs");
    expect(html).toContain("—");
    // No generic emoji usage in the design.
    expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });

  it("shows real stats and escapes nothing unescaped in totals", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    await verifyWithToken(harness, upload.verification_token!);
    const html = await (await harness.fetch("/")).text();
    expect(html).toMatch(/<dt>Keys indexed<\/dt><dd>1<\/dd>/);
    expect(html).toMatch(/<dt>Verified UIDs<\/dt><dd>1<\/dd>/);
  });

  it("supports HEAD for HTML pages", async () => {
    const harness = createHarness();
    const head = await harness.fetch("/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("text/html");
    expect(await head.text()).toBe("");
  });
});

describe("search page", () => {
  it("prompts for a query and shows helpful examples", async () => {
    const harness = createHarness();
    for (const path of ["/search", "/search?q=", "/search?q=%20%20"]) {
      const response = await harness.fetch(path);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("Start with what you know");
      expect(html).toContain('action="/search"');
      assertNoInlineScriptsOrStyles(html);
    }
  });

  it("hides unverified UIDs and shows verified keys after confirmation", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);

    const before = await harness.fetch("/search?q=alice%40rnp");
    expect(before.status).toBe(200);
    const beforeHtml = await before.text();
    expect(beforeHtml).toContain("No keys found");
    expect(beforeHtml).not.toContain(ALICE_FP);

    await verifyWithToken(harness, upload.verification_token!);

    const after = await harness.fetch("/search?q=ALICE%40RNP");
    expect(after.status).toBe(200);
    const afterHtml = await after.text();
    expect(afterHtml).toContain("alice@rnp");
    expect(afterHtml).toContain("Alice");
    expect(afterHtml).toContain("Verified address");
    expect(afterHtml).toContain(ALICE_FP);
    expect(afterHtml).toContain(`/keys/${ALICE_FP}`);
    expect(afterHtml).toContain(`/keys/${ALICE_FP}.asc`);
    expect(afterHtml).toContain(`/keys/${ALICE_FP}.gpg`);
    assertNoInlineScriptsOrStyles(afterHtml);

    const byName = await (await harness.fetch("/search?q=lic")).text();
    expect(byName).toContain("Alice");
    const byFp = await (await harness.fetch("/search?q=73EDCC91")).text();
    expect(byFp).toContain(ALICE_FP);
    const byKeyId = await (await harness.fetch("/search?q=0451")).text();
    expect(byKeyId).toContain(ALICE_FP);
  });

  it("returns 400 with a cause and fix for invalid queries", async () => {
    const harness = createHarness();
    const long = "a".repeat(201);
    const response = await harness.fetch(`/search?q=${long}`);
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain("Search term not accepted");
    expect(html).toContain("limited to 200 characters");
    assertNoInlineScriptsOrStyles(html);

    const badEmail = await harness.fetch("/search?q=bad%20address%40example.org");
    expect(badEmail.status).toBe(400);
    expect(await badEmail.text()).toContain("Enter an email address like name@example.org");
  });

  it("escapes hostile query strings in results and inputs", async () => {
    const harness = createHarness();
    const payloads = [
      "%3Cscript%3Ealert(1)%3C%2Fscript%3E",
      "%22%3E%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E",
      "%22%3E%3Cscript%3Ealert(%27x%27)%3C%2Fscript%3E",
    ];
    for (const payload of payloads) {
      const response = await harness.fetch(`/search?q=${payload}`);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain("<script>alert");
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("&lt;");
      assertNoInlineScriptsOrStyles(html);
    }
  });
});

describe("key detail page", () => {
  it("renders verified UIDs, copyable fingerprint, and download links", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    await verifyWithToken(harness, upload.verification_token!);

    const response = await harness.fetch(`/keys/${ALICE_FP}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    assertNoInlineScriptsOrStyles(html);
    expect(html).toContain("<h1 class=\"page-title\">Alice</h1>");
    expect(html).toContain("Alice &lt;alice@rnp&gt;");
    expect(html).toContain("Verified address");
    expect(html).toContain("73ED CC91 19AF C8E2 DBBD CDE5 0451 4096 69FF DE3C");
    expect(html).toContain(`data-copy="${ALICE_FP}"`);
    expect(html).toContain(`href="/keys/${ALICE_FP}.asc"`);
    expect(html).toContain(`href="/keys/${ALICE_FP}.gpg"`);
    expect(html).toContain("0451409669FFDE3C");
    expect(html).toContain("EdDSA");
    expect(html).toContain("Download .asc");
    expect(html).toContain("Download .gpg");
    expect(html).toContain(`/keys/${ALICE_FP}`);
    expect(html).toContain("https://keys.example/keys/" + ALICE_FP + ".asc");

    const lower = await harness.fetch(`/keys/${ALICE_FP.toLowerCase()}`);
    expect(lower.status).toBe(200);
    expect(await lower.text()).toContain("Alice");

    const alias = await harness.fetch(`/key/${ALICE_FP.toLowerCase()}`, { redirect: "manual" });
    expect(alias.status).toBe(301);
    expect(alias.headers.get("location")).toBe(`/keys/${ALICE_FP}`);
  });

  it("handles unverified keys, unknown keys, and invalid aliases", async () => {
    const harness = createHarness();
    await uploadAlice(harness);

    const unverified = await harness.fetch(`/keys/${ALICE_FP}`);
    expect(unverified.status).toBe(200);
    const unverifiedHtml = await unverified.text();
    expect(unverifiedHtml).toContain("Awaiting verification");
    expect(unverifiedHtml).toContain("none of its User IDs has confirmed an email address yet");
    expect(unverifiedHtml).not.toContain("alice@rnp</span>");

    const unknown = await harness.fetch(`/keys/${"C".repeat(40)}`);
    expect(unknown.status).toBe(404);
    const unknownHtml = await unknown.text();
    expect(unknownHtml).toContain("Not in the register.");
    expect(unknownHtml).toContain('name="robots" content="noindex"');
    assertNoInlineScriptsOrStyles(unknownHtml);

    expect((await harness.fetch("/keys/not-a-fingerprint")).status).toBe(404);
    expect((await harness.fetch("/key/nope")).status).toBe(404);
  });

  it("escapes hostile User IDs on the detail page", async () => {
    const harness = createHarness();
    const key = await uploadHostileKey(harness);
    const response = await harness.fetch(`/keys/${key.fingerprint}`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).toContain("Verified address");
    assertNoInlineScriptsOrStyles(html);

    const search = await harness.fetch("/search?q=Evil");
    expect(search.status).toBe(200);
    const searchHtml = await search.text();
    expect(searchHtml).not.toContain("<script>alert(2)</script>");
    expect(searchHtml).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("returns 404 for unknown routes with branding", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/no-such-page");
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain("Not in the register.");
    expect(html).toContain("/assets/brand/symbol.svg");
    expect(html).toContain("RNP Keys");
    assertNoInlineScriptsOrStyles(html);
  });
});

describe("publish page and server-rendered fallback", () => {
  it("renders the upload form with progressive enhancement hooks", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/publish");
    expect(response.status).toBe(200);
    const html = await response.text();
    assertNoInlineScriptsOrStyles(html);
    expect(html).toContain("Publish your public key");
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/publish"');
    expect(html).toContain('enctype="multipart/form-data"');
    expect(html).toContain('type="file"');
    expect(html).toContain("data-key-file");
    expect(html).toContain("data-key-text");
    expect(html).toContain("data-dropzone");
    expect(html).toContain("data-publish-form");
    expect(html).toContain("What happens next");
    expect(html).toContain("Only public keys are accepted");
  });

  it("accepts a multipart file upload and links to the verification page", async () => {
    const harness = createHarness();
    const binary = decodeArmor(readFixture("alice-pub.asc"));
    const form = new FormData();
    form.append("key_file", new File([toArrayBuffer(binary)], "alice-pub.asc", { type: "text/plain" }));
    form.append("key_text", "");
    const response = await harness.fetch("/publish", { method: "POST", body: form });
    expect(response.status).toBe(201);
    const html = await response.text();
    assertNoInlineScriptsOrStyles(html);
    expect(html).toContain("Key stored");
    expect(html).toContain(ALICE_FP);
    expect(html).toContain("Development verification links");
    const token = extractVerifyToken(html);
    expect(token).not.toBeNull();

    const verifyGet = await harness.fetch(`/verify?token=${token}`);
    expect(verifyGet.status).toBe(200);
    expect(await verifyGet.text()).toContain("Confirm this email address?");
    const verify = await harness.fetch("/verify", verifyFormInit(token!));
    expect(verify.status).toBe(200);
    const verifyHtml = await verify.text();
    assertNoInlineScriptsOrStyles(verifyHtml);
    expect(verifyHtml).toContain("Address verified.");
    expect(verifyHtml).toContain("Alice &lt;alice@rnp&gt;");
    expect(verifyHtml).toContain("Verified address");
    expect(verifyHtml).toContain('name="robots" content="noindex"');
    expect(verify.headers.get("cache-control")).toBe("no-store");
    expect(verifyHtml).not.toContain(token!);

    const search = await harness.fetch("/search?q=alice%40rnp");
    expect(await search.text()).toContain(ALICE_FP);
  });

  it("accepts a urlencoded pasted armored key", async () => {
    const harness = createHarness();
    const body = new URLSearchParams({ key_text: readFixture("basil-pub.asc") });
    const response = await harness.fetch("/publish", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    expect(response.status).toBe(201);
    const html = await response.text();
    expect(html).toContain(BASIL_FP);
    expect(html).toContain("Development verification links");
  });

  it("shows escaped errors for invalid or empty submissions", async () => {
    const harness = createHarness();
    const hostile = "<script>alert(1)</script>";
    const body = new URLSearchParams({ key_text: hostile });
    const response = await harness.fetch("/publish", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain("Key not published");
    expect(html).toContain("Fix the input and try again.");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain(hostile);
    assertNoInlineScriptsOrStyles(html);

    const empty = await harness.fetch("/publish", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ key_text: "   " }),
    });
    expect(empty.status).toBe(400);
    expect(await empty.text()).toContain("Choose a public key file or paste an armored public key.");

    const wrongType = await harness.fetch("/publish", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    expect(wrongType.status).toBe(415);

    const secretKey = buildSyntheticKey({ createdAt: 1740000200 });
    const secret = concat(secretKey.binary, newPacket(5, new Uint8Array([4, 0, 0, 0, 0])));
    const secretForm = new FormData();
    secretForm.append("key_file", new File([toArrayBuffer(secret)], "secret.gpg", { type: "application/octet-stream" }));
    const secretResponse = await harness.fetch("/publish", { method: "POST", body: secretForm });
    expect(secretResponse.status).toBe(400);
    expect(await secretResponse.text()).toContain("secret-key packet");
  });

  it("returns a 405 HTML page for unsupported methods and lets HEAD work", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/", { method: "POST" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toContain("GET");
    expect(response.headers.get("allow")).toContain("HEAD");
    const html = await response.text();
    expect(html).toContain("That method is not supported here.");
    expect(html).toContain("/assets/brand/symbol.svg");
    assertNoInlineScriptsOrStyles(html);
  });
});

describe("verify page", () => {
  it("consumes tokens exactly once and reports expiry, reuse, and unknown tokens", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    const confirmPage = await harness.fetch(`/verify?token=${upload.verification_token}`);
    expect(confirmPage.status).toBe(200);
    expect(confirmPage.headers.get("cache-control")).toBe("no-store");
    const confirmHtml = await confirmPage.text();
    expect(confirmHtml).toContain("Confirm this email address?");
    expect(confirmHtml).not.toContain("Address verified.");

    // Opening/HEAD does not consume the token.
    const head = await harness.fetch(`/verify?token=${upload.verification_token}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    const stillPending = harness.query<{ consumed_at: number | null }>(
      "SELECT consumed_at FROM verification_challenges",
    )[0]!;
    expect(stillPending.consumed_at).toBeNull();

    const first = await harness.fetch("/verify", verifyFormInit(upload.verification_token!));
    expect(first.status).toBe(200);
    const firstHtml = await first.text();
    expect(firstHtml).toContain("Address verified.");
    expect(firstHtml).toContain("This link works once and is now consumed.");

    const reused = await harness.fetch("/verify", verifyFormInit(upload.verification_token!));
    expect(reused.status).toBe(400);
    expect(await reused.text()).toContain("This link was already used.");

    // The HTML page and the JSON endpoint share the same one-time token.
    const apiVerify = await verifyWithToken(harness, upload.verification_token!);
    expect(apiVerify.response.status).toBe(400);
    expect(apiVerify.body.error).toBe("token_used");

    const unknown = await harness.fetch("/verify", verifyFormInit("d".repeat(64)));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("Verification link not recognized.");

    const missing = await harness.fetch("/verify");
    expect(missing.status).toBe(400);
    expect(await missing.text()).toContain("Verification link not recognized.");

    const malformed = await harness.fetch("/verify?token=abc");
    expect(malformed.status).toBe(400);
    const malformedPost = await harness.fetch("/verify", verifyFormInit("abc"));
    expect(malformedPost.status).toBe(400);
  });

  it("reports expired tokens with the cause and fix", async () => {
    const harness = createHarness();
    const upload = await uploadAlice(harness);
    harness.exec("UPDATE verification_challenges SET expires_at = 1");
    const response = await harness.fetch("/verify", verifyFormInit(upload.verification_token!));
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain("This link has expired.");
    expect(html).toContain("Publish your key again to get a new link.");
  });
});

describe("docs, robots, and sitemap", () => {
  it("renders API documentation with curl examples", async () => {
    const harness = createHarness();
    const response = await harness.fetch("/docs");
    expect(response.status).toBe(200);
    const html = await response.text();
    assertNoInlineScriptsOrStyles(html);
    expect(html).toContain("Keyserver API");
    expect(html).toContain("/api/health");
    expect(html).toContain("/api/stats");
    expect(html).toContain("/api/keys/search?q=");
    expect(html).toContain("/api/keys/&lt;fingerprint&gt;");
    expect(html).toContain("/api/verify");
    expect(html).toContain("DELETE");
    expect(html).toContain("Authorization: Bearer $OPS_TOKEN");
    expect(html).toContain("curl -X POST");
    expect(html).toContain("data-copy-code");
    expect(html).toContain("ALLOW_DEV_TOKENS=true");
    expect(html).toContain("Content-Security-Policy");
  });

  it("serves robots.txt and a sitemap that includes verified keys only", async () => {
    const harness = createHarness();
    const robots = await harness.fetch("/robots.txt");
    expect(robots.status).toBe(200);
    expect(robots.headers.get("content-type")).toContain("text/plain");
    const robotsText = await robots.text();
    expect(robotsText).toContain("User-agent: *");
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).toContain("Disallow: /verify");
    expect(robotsText).toContain("Sitemap: https://keys.example/sitemap.xml");

    const before = await harness.fetch("/sitemap.xml");
    expect(before.status).toBe(200);
    expect(before.headers.get("content-type")).toContain("application/xml");
    const beforeXml = await before.text();
    expect(beforeXml).toContain("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
    expect(beforeXml).toContain("<loc>https://keys.example/</loc>");
    expect(beforeXml).toContain("<loc>https://keys.example/publish</loc>");
    expect(beforeXml).toContain("<loc>https://keys.example/docs</loc>");
    expect(beforeXml).not.toContain(ALICE_FP);

    const upload = await uploadAlice(harness);
    const stillUnverified = await (await harness.fetch("/sitemap.xml")).text();
    expect(stillUnverified).not.toContain(ALICE_FP);

    await verifyWithToken(harness, upload.verification_token!);
    const afterXml = await (await harness.fetch("/sitemap.xml")).text();
    expect(afterXml).toContain(`<loc>https://keys.example/keys/${ALICE_FP}</loc>`);
  });
});

describe("static assets and design system", () => {
  it("ships self-hosted fonts, brand assets, styles, and client scripts", () => {
    const publicDir = join(ROOT, "public");
    for (const relative of [
      "styles.css",
      "app.js",
      "theme.js",
      "favicon.png",
      "favicon-192x192.png",
      "assets/brand/symbol.svg",
      "assets/brand/wordmark.svg",
      "assets/brand/og.png",
      "fonts/OFL.txt",
      "_headers",
    ]) {
      const path = join(publicDir, relative);
      expect(existsSync(path), relative).toBe(true);
      expect(statSync(path).size, relative).toBeGreaterThan(0);
    }

    const css = readFileSync(join(publicDir, "styles.css"), "utf8");
    for (const marker of [
      "@font-face",
      '"IBM Plex Sans"',
      '"IBM Plex Mono"',
      "#1a7bec",
      "#00dfb7",
      "#ffdc4a",
      "#14172b",
      "--bg: #f8fbfe",
      ".dark {",
      "prefers-reduced-motion",
      ".gradient-rule",
      ".keyline-lens",
      ".skip-link",
      ":focus-visible",
    ]) {
      expect(css, marker).toContain(marker);
    }
    expect(css).not.toMatch(/https?:\/\//);
    expect(css).not.toContain("googleapis");
    expect(css).not.toContain("@import");

    const fontUrls = [...css.matchAll(/url\("(\/fonts\/[^"]+)"\)/g)].map((match) => match[1]!);
    expect(fontUrls.length).toBeGreaterThanOrEqual(9);
    for (const url of fontUrls) {
      expect(existsSync(join(publicDir, url)), url).toBe(true);
    }
    const fontFiles = readdirSync(join(publicDir, "fonts"));
    expect(fontFiles.filter((name) => name.endsWith(".woff2")).length).toBeGreaterThanOrEqual(9);

    const appJs = readFileSync(join(publicDir, "app.js"), "utf8");
    expect(appJs).toContain("data-lookup-input");
    expect(appJs).toContain("data-publish-form");
    expect(appJs).toContain("data-theme-toggle");
    expect(appJs).toContain("rnp-theme");
    expect(appJs).toContain("/api/keys");
    expect(appJs).toContain("prefers-reduced-motion");

    const themeJs = readFileSync(join(publicDir, "theme.js"), "utf8");
    expect(themeJs).toContain("rnp-theme");
    expect(themeJs).toContain('classList.toggle("dark"');

    const symbol = readFileSync(join(publicDir, "assets/brand/symbol.svg"), "utf8");
    expect(symbol).toContain("#ffdc4a");
    expect(symbol).toContain("#1a7bec");
    expect(symbol).toContain("#00dfb7");

    const ofl = readFileSync(join(publicDir, "fonts/OFL.txt"), "utf8");
    expect(ofl).toContain("SIL Open Font License");
    expect(ofl).toContain("IBM Corp.");
    const headers = readFileSync(join(publicDir, "_headers"), "utf8");
    expect(headers).toContain("X-Content-Type-Options: nosniff");
    expect(headers).toContain("Referrer-Policy: no-referrer");
    expect(headers).toContain("Cross-Origin-Opener-Policy: same-origin");
    expect(headers).toContain("Cross-Origin-Resource-Policy: same-origin");
    expect(headers).toContain("/fonts/*");
    expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
  });
});
