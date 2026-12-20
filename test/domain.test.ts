import { describe, expect, it } from "vitest";
import { loadConfig, type Env } from "../src/env";
import { normalizeFingerprint, normalizeSearchQuery, SEARCH_RESULT_LIMIT } from "../src/domain/search";
import {
  generateVerificationToken,
  hashVerificationToken,
  normalizeVerificationToken,
  secureCompare,
  VERIFICATION_TOKEN_TTL_SECONDS,
} from "../src/domain/token";
import { escapeHtml, html, trusted } from "../src/web/html";

const fakeDb = {} as Env["DB"];

describe("environment configuration", () => {
  it("applies safe defaults", () => {
    const config = loadConfig({ DB: fakeDb });
    expect(config).toEqual({
      serviceName: "keys.rnpgp.org",
      opsToken: null,
      allowDevTokens: false,
      emailBinding: null,
      emailFrom: null,
      maxKeyBytes: 1024 * 1024,
      publicOrigin: null,
    });
  });

  it("parses flags, limits, and optional bindings", () => {
    expect(loadConfig({ DB: fakeDb, ALLOW_DEV_TOKENS: "true" }).allowDevTokens).toBe(true);
    expect(loadConfig({ DB: fakeDb, ALLOW_DEV_TOKENS: "TRUE" }).allowDevTokens).toBe(true);
    expect(loadConfig({ DB: fakeDb, ALLOW_DEV_TOKENS: "1" }).allowDevTokens).toBe(true);
    expect(loadConfig({ DB: fakeDb, ALLOW_DEV_TOKENS: "false" }).allowDevTokens).toBe(false);
    expect(loadConfig({ DB: fakeDb, ALLOW_DEV_TOKENS: "yes" }).allowDevTokens).toBe(false);

    expect(loadConfig({ DB: fakeDb, OPS_TOKEN: "" }).opsToken).toBeNull();
    expect(loadConfig({ DB: fakeDb, OPS_TOKEN: "secret" }).opsToken).toBe("secret");
    expect(loadConfig({ DB: fakeDb, SERVICE_NAME: "  " }).serviceName).toBe("keys.rnpgp.org");
    expect(loadConfig({ DB: fakeDb, SERVICE_NAME: " keys.example " }).serviceName).toBe("keys.example");
    expect(loadConfig({ DB: fakeDb, EMAIL_FROM: "  " }).emailFrom).toBeNull();
    expect(loadConfig({ DB: fakeDb, EMAIL_FROM: " verify@example.org " }).emailFrom).toBe("verify@example.org");

    expect(loadConfig({ DB: fakeDb, MAX_KEY_BYTES: "2048" }).maxKeyBytes).toBe(2048);
    expect(loadConfig({ DB: fakeDb, MAX_KEY_BYTES: "10" }).maxKeyBytes).toBe(1024 * 1024);
    expect(loadConfig({ DB: fakeDb, MAX_KEY_BYTES: "not-a-number" }).maxKeyBytes).toBe(1024 * 1024);
    expect(loadConfig({ DB: fakeDb, MAX_KEY_BYTES: "999999999" }).maxKeyBytes).toBe(10 * 1024 * 1024);

    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "https://keys.rnpgp.org/" }).publicOrigin).toBe(
      "https://keys.rnpgp.org",
    );
    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "http://localhost:8787" }).publicOrigin).toBe(
      "http://localhost:8787",
    );
    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "  " }).publicOrigin).toBeNull();
    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "javascript:alert(1)" }).publicOrigin).toBeNull();
    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "https://keys.example/path" }).publicOrigin).toBeNull();
    expect(loadConfig({ DB: fakeDb, PUBLIC_ORIGIN: "https://user@keys.example" }).publicOrigin).toBeNull();
  });
});

describe("search query normalization", () => {
  it("classifies fingerprint, email, name, and invalid queries", () => {
    expect(normalizeSearchQuery(null)).toMatchObject({ ok: false, code: "missing_query" });
    expect(normalizeSearchQuery("   ")).toMatchObject({ ok: false, code: "missing_query" });

    const fp = normalizeSearchQuery(" 73edcc91 ");
    expect(fp.ok && fp.value).toEqual({ raw: "73edcc91", query: "73EDCC91", mode: "fingerprint" });

    const shortHex = normalizeSearchQuery("abc");
    expect(shortHex.ok && shortHex.value.mode).toBe("name");

    const email = normalizeSearchQuery("Alice@Example.ORG");
    expect(email.ok && email.value).toEqual({ raw: "Alice@Example.ORG", query: "alice@example.org", mode: "email" });

    const name = normalizeSearchQuery("Alice Smith");
    expect(name.ok && name.value).toEqual({ raw: "Alice Smith", query: "Alice Smith", mode: "name" });

    expect(normalizeSearchQuery("a".repeat(201))).toMatchObject({ ok: false, code: "invalid_query" });
    expect(normalizeSearchQuery("a".repeat(64))).toMatchObject({ ok: true });
    expect(normalizeSearchQuery("a".repeat(65))).toMatchObject({ ok: false, code: "invalid_query" });
    expect(normalizeSearchQuery("bad email@example.org")).toMatchObject({ ok: false, code: "invalid_query" });
    expect(normalizeSearchQuery("abc\u0000def")).toMatchObject({ ok: false, code: "invalid_query" });
    expect(SEARCH_RESULT_LIMIT).toBe(50);
  });

  it("normalizes 40- and 64-character fingerprints", () => {
    const fp = "73edcc9119afc8e2dbbdcde50451409669ffde3c";
    const v6 = "cb186c4f0609a697e4d52dfa6c722b0c1f1e27c18a56708f6525ec27bad9acc9";
    expect(normalizeFingerprint(fp)).toBe(fp.toUpperCase());
    expect(normalizeFingerprint("  " + fp + " ")).toBe(fp.toUpperCase());
    expect(normalizeFingerprint(v6)).toBe(v6.toUpperCase());
    expect(normalizeFingerprint(fp + "a")).toBeNull();
    expect(normalizeFingerprint(v6 + "a")).toBeNull();
    expect(normalizeFingerprint("zz" + fp.slice(2))).toBeNull();
    expect(normalizeFingerprint("abcd")).toBeNull();
  });
});

describe("verification tokens", () => {
  it("generates random 32-byte hex tokens and hashes them with SHA-256", async () => {
    const a = generateVerificationToken();
    const b = generateVerificationToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    const hash = await hashVerificationToken(a);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(a);
    expect(await hashVerificationToken(a)).toBe(hash);
    expect(VERIFICATION_TOKEN_TTL_SECONDS).toBe(24 * 60 * 60);
  });

  it("normalizes token input and rejects malformed values", () => {
    const token = "a".repeat(64);
    expect(normalizeVerificationToken(`  ${"A".repeat(64)}  `)).toBe(token);
    expect(normalizeVerificationToken(token)).toBe(token);
    expect(normalizeVerificationToken("abc")).toBeNull();
    expect(normalizeVerificationToken("g".repeat(64))).toBeNull();
    expect(normalizeVerificationToken("a".repeat(65))).toBeNull();
    expect(normalizeVerificationToken("a".repeat(300))).toBeNull();
    expect(normalizeVerificationToken(null)).toBeNull();
    expect(normalizeVerificationToken(123)).toBeNull();
  });

  it("compares secrets in constant-length digests", async () => {
    expect(await secureCompare("secret", "secret")).toBe(true);
    expect(await secureCompare("secret", "secreu")).toBe(false);
    expect(await secureCompare("secret", "secret-longer")).toBe(false);
  });
});

describe("HTML escaping", () => {
  it("escapes all HTML-significant characters", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'quote'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quote&#39;",
    );
  });

  it("auto-escapes interpolations while preserving nested SafeHtml and arrays", () => {
    const name = `<img src=x onerror="alert(1)">`;
    const rendered = html`<p title="${name}">Hello ${name}</p>`.value;
    expect(rendered).toBe(
      `<p title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt;">Hello &lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>`,
    );
    const nested = html`<div>${[html`<b>${"a&b"}</b>`, null, undefined, false, "text"]}</div>`.value;
    expect(nested).toBe("<div><b>a&amp;b</b>text</div>");
    expect(trusted("<svg></svg>").value).toBe("<svg></svg>");
    expect(html`<p>${trusted("<em>ok</em>")}</p>`.value).toBe("<p><em>ok</em></p>");
  });
});
