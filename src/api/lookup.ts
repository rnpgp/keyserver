import { AppError } from "../domain/errors";
import { encodeArmor, maxArmoredKeyBytes, normalizeEmail, parsePublicKey } from "../opengp";
import { normalizeFingerprint } from "../domain/search";
import { nowSeconds } from "../domain/time";
import { readBodyText, requestMediaType } from "../http/request";
import { TEXT_CONTENT_TYPE, textResponse } from "../http/response";
import type { RequestContext } from "../http/context";
import { getKeyDetail, processUpload, searchKeys } from "../service";

const PGP_KEY_CONTENT_TYPE = "application/pgp-keys";
const LOOKUP_CACHE_CONTROL = "public, max-age=300";
const HEX_KEY_ID = /^[0-9A-Fa-f]{16}$/;

function lookupError(status: number, message: string): Response {
  return textResponse(`${message}\n`, TEXT_CONTENT_TYPE, status);
}

function armoredKey(material: Uint8Array): Response {
  return textResponse(encodeArmor(material), PGP_KEY_CONTENT_TYPE, 200, {
    "Cache-Control": LOOKUP_CACHE_CONTROL,
  });
}

function normalizeHkpSearch(raw: string | null): string | null {
  if (raw === null) return null;
  let search = raw.trim();
  if (search.startsWith("<") && search.endsWith(">") && search.length > 2) {
    search = search.slice(1, -1).trim();
  }
  if (/^0x/i.test(search)) {
    search = search.slice(2).trim();
  }
  return search.length === 0 ? null : search;
}

/** Percent-encodes a User ID for the machine-readable HKP index format. */
function hkpPercentEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let out = "";
  for (const byte of bytes) {
    const ch = String.fromCharCode(byte);
    if (/^[A-Za-z0-9._~-]$/.test(ch)) {
      out += ch;
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return out;
}

/**
 * HKP read endpoints for common OpenPGP clients:
 *   GET /pks/lookup?op=get&search=0x<fingerprint-or-key-id>
 *   GET /pks/lookup?op=get&search=<verified-email>
 *   GET /pks/lookup?op=index&search=<fingerprint-keyid-email>[&options=mr]
 *
 * `op=get` requires a unique match and returns the ASCII-armored key.
 * `op=index` returns the machine-readable index format (one `pub` line per
 * matching key and one `uid` line per verified User ID). The index reports
 * the primary key size and creation time when known; key expiry metadata is
 * not stored by this keyserver and the expiration field is left empty.
 */
export async function handleHkpLookup(ctx: RequestContext): Promise<Response> {
  const op = (ctx.url.searchParams.get("op") ?? "").trim().toLowerCase();
  if ((op !== "get") && (op !== "index")) {
    return lookupError(400, "Unsupported HKP operation. Use op=get or op=index.");
  }
  const search = normalizeHkpSearch(ctx.url.searchParams.get("search"));
  if (search === null) {
    return lookupError(400, "Missing search term. Provide a fingerprint, key ID, or verified email address.");
  }
  let results;
  try {
    results = await searchKeys(ctx.store, search);
  } catch (cause) {
    if (cause instanceof AppError) {
      return lookupError(cause.status, cause.message);
    }
    throw cause;
  }
  if (results.results.length === 0) {
    return lookupError(404, "No key found for that search.");
  }
  if (op === "index") {
    const lines = [`info:1:${results.results.length}`];
    for (const summary of results.results) {
      const detail = await getKeyDetail(ctx.store, summary.fingerprint);
      if (!detail) continue;
      let keyBits = 0;
      try {
        keyBits = (await parsePublicKey(detail.key.key_material)).keyBits;
      } catch {
        keyBits = 0;
      }
      lines.push(
        `pub:${summary.key_id}:${summary.algorithm}:${keyBits}:${summary.created_at}::`,
      );
      for (const uid of summary.uids) {
        lines.push(`uid:${hkpPercentEncode(uid.uid)}:${summary.created_at}::`);
      }
    }
    return textResponse(`${lines.join("\n")}\n`, TEXT_CONTENT_TYPE, 200, {
      "Cache-Control": LOOKUP_CACHE_CONTROL,
    });
  }
  if (results.results.length > 1) {
    return lookupError(404, "More than one key matches that search; use a full fingerprint.");
  }
  const detail = await getKeyDetail(ctx.store, results.results[0]!.fingerprint);
  if (!detail) {
    return lookupError(404, "No key found for that search.");
  }
  return armoredKey(detail.key.key_material);
}

function decodePathParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

async function keyByFingerprint(ctx: RequestContext, raw: string): Promise<Response> {
  const fingerprint = normalizeFingerprint(decodePathParam(raw) ?? "");
  if (fingerprint === null) {
    return lookupError(404, "No key found for that fingerprint.");
  }
  const detail = await getKeyDetail(ctx.store, fingerprint);
  if (!detail) {
    return lookupError(404, "No key found for that fingerprint.");
  }
  return armoredKey(detail.key.key_material);
}

async function keyByKeyId(ctx: RequestContext, raw: string): Promise<Response> {
  const keyId = decodePathParam(raw)?.trim() ?? "";
  if (!HEX_KEY_ID.test(keyId)) {
    return lookupError(404, "No key found for that key ID.");
  }
  const normalized = keyId.toUpperCase();
  const matches = (await ctx.store.searchByFingerprintPrefix(normalized, 50)).filter(
    (key) => key.key_id.toUpperCase() === normalized,
  );
  if (matches.length !== 1) {
    return lookupError(404, "No unique key found for that key ID.");
  }
  return armoredKey(matches[0]!.key_material);
}

async function keyByEmail(ctx: RequestContext, raw: string): Promise<Response> {
  const decoded = decodePathParam(raw);
  const email = decoded === null ? null : normalizeEmail(decoded);
  if (email === null) {
    return lookupError(404, "No key found for that email address.");
  }
  const matches = await ctx.store.searchByVerifiedEmail(email, 2);
  if (matches.length !== 1) {
    return lookupError(404, "No unique verified key found for that email address.");
  }
  return armoredKey(matches[0]!.key_material);
}

/**
 * VKSM-compatible read endpoints used by OpenPGP clients:
 *   GET /vks/v1/by-fingerprint/<fingerprint>
 *   GET /vks/v1/by-keyid/<16-hex-key-id>
 *   GET /vks/v1/by-email/<verified-email>
 */
export async function handleVksLookup(
  ctx: RequestContext,
  kind: "fingerprint" | "keyid" | "email",
  raw: string,
): Promise<Response> {
  if (kind === "fingerprint") return keyByFingerprint(ctx, raw);
  if (kind === "keyid") return keyByKeyId(ctx, raw);
  return keyByEmail(ctx, raw);
}

/**
 * HKP add endpoint:
 *   POST /pks/add
 *   Content-Type: application/x-www-form-urlencoded
 *   keytext=<ASCII-armored public key>
 *
 * The key passes through the same structural validation, append-only update
 * rules and email verification workflow as `POST /api/keys`. Verification
 * tokens are never returned in the plain-text HKP response; challenges are
 * delivered through the configured Email binding (or remain available only
 * through the JSON upload API when dev tokens are enabled).
 */
export async function handleHkpAdd(ctx: RequestContext): Promise<Response> {
  const media = requestMediaType(ctx.request);
  if (media !== "application/x-www-form-urlencoded") {
    return lookupError(
      415,
      "Unsupported Content-Type. Send keytext as application/x-www-form-urlencoded.",
    );
  }
  const limit = Math.ceil(maxArmoredKeyBytes(ctx.config.maxKeyBytes) * 3) + 4096;
  let body: string;
  try {
    body = await readBodyText(ctx.request, limit, "key_too_large");
  } catch (cause) {
    if (cause instanceof AppError) {
      return lookupError(cause.status, cause.message);
    }
    throw cause;
  }
  const keytext = new URLSearchParams(body).get("keytext");
  if (keytext === null || keytext.trim().length === 0) {
    return lookupError(400, "Missing keytext field. Send keytext as application/x-www-form-urlencoded.");
  }
  try {
    const result = await processUpload(keytext, {
      store: ctx.store,
      config: ctx.config,
      origin: ctx.origin,
      now: nowSeconds(),
    });
    const pending = result.verification.challenges;
    const status = result.created ? "created" : "existing";
    const verification =
      pending > 0 ?
        `verification pending for ${pending} email address${pending === 1 ? "" : "es"}`
      : "no verification pending";
    return textResponse(
      `Key ${result.view.fingerprint} (${result.view.key_id}) ${status}; ${verification}.\n`,
      TEXT_CONTENT_TYPE,
      200,
      { "Cache-Control": "no-store" },
    );
  } catch (cause) {
    if (cause instanceof AppError) {
      return lookupError(cause.status, cause.message);
    }
    throw cause;
  }
}
