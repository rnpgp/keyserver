import { AppError } from "../domain/errors";
import { encodeArmor, normalizeEmail } from "../opengp";
import { normalizeFingerprint } from "../domain/search";
import { TEXT_CONTENT_TYPE, textResponse } from "../http/response";
import type { RequestContext } from "../http/context";
import { getKeyDetail, searchKeys } from "../service";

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

/**
 * HKP read endpoint for common OpenPGP clients:
 *   GET /pks/lookup?op=get&search=0x<fingerprint-or-key-id>
 *   GET /pks/lookup?op=get&search=<verified-email>
 * `op=index` is not implemented because the service does not store key
 * length or expiry metadata; callers can use the JSON search API instead.
 */
export async function handleHkpLookup(ctx: RequestContext): Promise<Response> {
  const op = (ctx.url.searchParams.get("op") ?? "").trim().toLowerCase();
  if (op === "index") {
    return lookupError(
      501,
      "op=index is not supported by this keyserver; use op=get with a fingerprint, key ID, or verified email address.",
    );
  }
  if (op !== "get") {
    return lookupError(400, "Unsupported HKP operation. Use op=get.");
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
