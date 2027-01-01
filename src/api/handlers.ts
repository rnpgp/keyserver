import { AppError } from "../domain/errors";
import { normalizeFingerprint } from "../domain/search";
import { nowSeconds } from "../domain/time";
import { isAuthorizedOps } from "../http/auth";
import type { RequestContext } from "../http/context";
import { isPlainObject, readBodyBytes, readBodyText, requestMediaType } from "../http/request";
import { errorResponse, htmlResponse, jsonResponse, textResponse } from "../http/response";
import { bytesToHex, encodeArmor, maxArmoredKeyBytes, toArrayBuffer } from "../opengp";
import { getKeyDetail, processUpload, searchKeys, verifyToken, type UploadResult } from "../service";
import { renderNotFoundPage } from "../web/pages";

const VERIFY_BODY_LIMIT = 16 * 1024;
const JSON_WRAPPER_ALLOWANCE = 64 * 1024;
const DOWNLOAD_CACHE_CONTROL = "public, max-age=300";

export function handleHealth(ctx: RequestContext): Response {
  return jsonResponse({ status: "ok", service: ctx.config.serviceName });
}

export async function handleStats(ctx: RequestContext): Promise<Response> {
  return jsonResponse(await ctx.store.stats());
}

export async function handleSearchApi(ctx: RequestContext): Promise<Response> {
  const query = ctx.url.searchParams.get("q");
  const results = await searchKeys(ctx.store, query);
  return jsonResponse({
    query: results.query.query,
    mode: results.query.mode,
    limit: results.limit,
    count: results.results.length,
    results: results.results,
  });
}

export async function handleKeyDetailApi(ctx: RequestContext): Promise<Response> {
  const detail = await getKeyDetail(ctx.store, ctx.params.fingerprint ?? "");
  if (!detail) {
    return errorResponse(404, "not_found", "No key with that fingerprint was found.");
  }
  return jsonResponse(detail.view);
}

function serializeUploadResult(result: UploadResult): Record<string, unknown> {
  const view = result.view;
  const verification: Record<string, unknown> = {
    required: result.verification.challenges > 0,
    emails: result.verification.emails,
    challenges: result.verification.challenges,
    mail: result.verification.mail,
    mail_available: result.verification.mailConfigured,
    sent: result.verification.sent,
    failed: result.verification.failed,
    dev_tokens: result.verification.devTokens,
  };
  const body: Record<string, unknown> = {
    created: result.created,
    status: result.created ? "created" : "existing",
    fingerprint: view.fingerprint,
    key_id: view.key_id,
    version: view.version,
    algorithm: view.algorithm,
    created_at: view.created_at,
    uids: result.uids,
    downloads: view.downloads,
    url: view.url,
    verification,
  };
  if (result.verification.devTokens && result.challenges.length > 0) {
    const first = result.challenges[0]!;
    body.verification_token = first.token;
    body.verification_url = first.url;
    body.verifications = result.challenges.map((challenge) => ({
      email: challenge.email,
      token: challenge.token,
      url: challenge.url,
    }));
  }
  return body;
}

export async function handleUploadApi(ctx: RequestContext): Promise<Response> {
  const media = requestMediaType(ctx.request);
  const maxKeyBytes = ctx.config.maxKeyBytes;
  const armoredLimit = maxArmoredKeyBytes(maxKeyBytes);
  let input: string | Uint8Array;

  if (media === "application/json") {
    const raw = await readBodyText(
      ctx.request,
      armoredLimit + Math.ceil(maxKeyBytes / 48) + JSON_WRAPPER_ALLOWANCE,
      "key_too_large",
    );
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new AppError(
        400,
        "invalid_request",
        'Request body must be valid JSON with a string "key" field.',
      );
    }
    if (!isPlainObject(data) || typeof data.key !== "string") {
      throw new AppError(
        400,
        "invalid_request",
        'JSON body must be an object with a string "key" field, for example {"key":"-----BEGIN PGP PUBLIC KEY BLOCK-----..."}.',
      );
    }
    input = data.key;
  } else if (
    media === "application/pgp-keys" ||
    media === "text/plain" ||
    media === "application/octet-stream"
  ) {
    const bytes = await readBodyBytes(ctx.request, armoredLimit, "key_too_large");
    if (bytes.length === 0) {
      throw new AppError(400, "empty", "The request body is empty. Send an ASCII-armored or binary public key.");
    }
    input = bytes;
  } else {
    throw new AppError(
      415,
      "unsupported_media_type",
      "Send the key as application/json, application/pgp-keys, text/plain, or application/octet-stream.",
    );
  }

  const result = await processUpload(input, {
    store: ctx.store,
    config: ctx.config,
    origin: ctx.origin,
    now: nowSeconds(),
  });
  return jsonResponse(serializeUploadResult(result), result.created ? 201 : 200);
}

export async function handleVerifyApi(ctx: RequestContext): Promise<Response> {
  const media = requestMediaType(ctx.request);
  if (media !== "application/json") {
    throw new AppError(
      415,
      "unsupported_media_type",
      'Send the verification token as JSON: {"token":"..."} with Content-Type: application/json.',
    );
  }
  const raw = await readBodyText(ctx.request, VERIFY_BODY_LIMIT);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new AppError(400, "invalid_request", 'Request body must be valid JSON: {"token":"..."}.');
  }
  if (!isPlainObject(data) || typeof data.token !== "string") {
    return errorResponse(400, "invalid_token", "Provide the verification token as {\"token\":\"...\"}.");
  }
  const result = await verifyToken(data.token, ctx.store, nowSeconds());
  if (!result.ok) {
    return errorResponse(result.status, result.code, result.message);
  }
  const fingerprint = result.fingerprint;
  return jsonResponse({
    verified: true,
    email: result.email,
    fingerprint,
    key_id: result.keyId,
    uids: result.uids,
    downloads: {
      asc: `/keys/${fingerprint}.asc`,
      gpg: `/keys/${fingerprint}.gpg`,
    },
    url: `/keys/${fingerprint}`,
  });
}

export async function handleDeleteApi(ctx: RequestContext): Promise<Response> {
  const authorized = await isAuthorizedOps(ctx.request, ctx.config.opsToken);
  if (!authorized) {
    return errorResponse(401, "unauthorized", "A valid operator bearer token is required.", {
      "WWW-Authenticate": 'Bearer realm="keyserver"',
    });
  }
  const fingerprint = normalizeFingerprint(ctx.params.fingerprint ?? "");
  if (fingerprint === null) {
    return errorResponse(404, "not_found", "No key with that fingerprint was found.");
  }
  const deleted = await ctx.store.deleteKey(fingerprint);
  if (!deleted) {
    return errorResponse(404, "not_found", "No key with that fingerprint was found.");
  }
  return jsonResponse({ deleted: true, fingerprint });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  for (const part of header.split(",")) {
    const candidate = part.trim();
    if (candidate === "*") return true;
    const normalized = candidate.startsWith("W/") ? candidate.slice(2) : candidate;
    if (normalized === etag) return true;
  }
  return false;
}

export async function handleDownload(ctx: RequestContext): Promise<Response> {
  const fingerprintInput = ctx.params.fingerprint ?? "";
  const format = ctx.params.format === "gpg" ? "gpg" : "asc";
  const detail = await getKeyDetail(ctx.store, fingerprintInput);
  if (!detail) {
    return htmlResponse(renderNotFoundPage(ctx), 404);
  }
  const material = detail.key.key_material;
  const fingerprint = detail.view.fingerprint;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(material)));
  const etag = `"${bytesToHex(digest)}"`;
  const sharedHeaders: Record<string, string> = {
    ETag: etag,
    "Cache-Control": DOWNLOAD_CACHE_CONTROL,
  };
  if (etagMatches(ctx.request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers: sharedHeaders });
  }
  if (format === "asc") {
    const armored = encodeArmor(material);
    return new Response(armored, {
      status: 200,
      headers: {
        "Content-Type": "application/pgp-keys",
        "Content-Disposition": `attachment; filename="${fingerprint}.asc"`,
        ...sharedHeaders,
      },
    });
  }
  return new Response(toArrayBuffer(material), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${fingerprint}.gpg"`,
      ...sharedHeaders,
    },
  });
}

export function handleSecurityTxt(ctx: RequestContext): Response {
  const body = [
    "Contact: mailto:security@rnpgp.org",
    "Contact: https://github.com/rnpgp/keyserver/security/advisories/new",
    `Canonical: ${ctx.origin}/.well-known/security.txt`,
    "Expires: 2027-12-31T23:59:59.000Z",
    "Preferred-Languages: en",
    "Policy: https://github.com/rnpgp/keyserver/blob/main/SECURITY.md",
    "Policy: https://github.com/rnpgp/keyserver/blob/main/docs/policy.md",
    "",
  ].join("\n");
  return textResponse(body, "text/plain; charset=utf-8", 200, {
    "Cache-Control": "public, max-age=3600",
  });
}
