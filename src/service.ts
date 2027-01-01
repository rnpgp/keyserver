import {
  buildVerificationEmail,
  sendVerificationEmail,
} from "./email";
import type { Config } from "./env";
import { AppError } from "./domain/errors";
import {
  normalizeFingerprint,
  normalizeSearchQuery,
  SEARCH_RESULT_LIMIT,
  type NormalizedSearchQuery,
} from "./domain/search";
import {
  generateVerificationToken,
  hashVerificationToken,
  normalizeVerificationToken,
  VERIFICATION_TOKEN_TTL_SECONDS,
} from "./domain/token";
import {
  OpenPgpError,
  algorithmName,
  algorithmSource,
  bytesToHex,
  parsePackets,
  parsePublicKey,
  TAG_SIGNATURE,
  type AlgorithmSource,
  type ParsedUid,
} from "./opengp";
import type {
  KeyRow,
  KeyserverStore,
  UidRow,
  VerifiedUidSummary,
} from "./store";

export interface PublicUidView {
  uid: string;
  name: string | null;
  email: string | null;
  verified: boolean;
  primary: boolean;
  verified_at: number | null;
}

export interface KeySummaryView {
  fingerprint: string;
  key_id: string;
  version: number;
  algorithm: number;
  algorithm_name: string;
  algorithm_source: AlgorithmSource | null;
  created_at: number;
  uids: PublicUidView[];
  downloads: { asc: string; gpg: string };
  url: string;
}

export interface SearchResults {
  query: NormalizedSearchQuery;
  limit: number;
  results: KeySummaryView[];
}

export interface UploadChallenge {
  email: string;
  uid: string;
  token: string;
  url: string;
  sent: boolean;
}

export type MailStatus = "not_needed" | "unconfigured" | "sent" | "partial" | "failed";

export interface UploadResult {
  created: boolean;
  key: KeyRow;
  view: KeySummaryView;
  uids: Array<{
    uid: string;
    name: string | null;
    email: string | null;
    verified: boolean;
    primary: boolean;
  }>;
  challenges: UploadChallenge[];
  verification: {
    emails: string[];
    challenges: number;
    mail: MailStatus;
    mailConfigured: boolean;
    sent: number;
    failed: number;
    devTokens: boolean;
  };
}

export type VerifyResult =
  | {
      ok: true;
      fingerprint: string;
      keyId: string;
      email: string;
      uids: VerifiedUidSummary[];
    }
  | {
      ok: false;
      status: 400 | 404;
      code: "invalid_token" | "token_expired" | "token_used";
      message: string;
    };

export function buildKeyView(key: KeyRow, verifiedUids: UidRow[]): KeySummaryView {
  const fingerprint = key.fingerprint;
  return {
    fingerprint,
    key_id: key.key_id,
    version: key.version,
    algorithm: key.algorithm,
    algorithm_name: algorithmName(key.algorithm),
    algorithm_source: algorithmSource(key.algorithm),
    created_at: key.created_at,
    uids: verifiedUids.map((uid) => ({
      uid: uid.uid,
      name: uid.name,
      email: uid.email,
      verified: true,
      primary: uid.is_primary === 1,
      verified_at: uid.verified_at,
    })),
    downloads: {
      asc: `/keys/${fingerprint}.asc`,
      gpg: `/keys/${fingerprint}.gpg`,
    },
    url: `/keys/${fingerprint}`,
  };
}

export async function searchKeys(
  store: KeyserverStore,
  rawQuery: string | null,
): Promise<SearchResults> {
  const normalized = normalizeSearchQuery(rawQuery);
  if (!normalized.ok) {
    throw new AppError(400, normalized.code, normalized.message);
  }
  const { value } = normalized;
  let keys: KeyRow[];
  if (value.mode === "fingerprint") {
    keys = await store.searchByFingerprintPrefix(value.query, SEARCH_RESULT_LIMIT);
  } else if (value.mode === "email") {
    keys = await store.searchByVerifiedEmail(value.query, SEARCH_RESULT_LIMIT);
  } else {
    keys = await store.searchByVerifiedName(value.query, SEARCH_RESULT_LIMIT);
  }
  const uidMap = await store.getVerifiedUidsForKeys(keys.map((key) => key.fingerprint));
  return {
    query: value,
    limit: SEARCH_RESULT_LIMIT,
    results: keys.map((key) => buildKeyView(key, uidMap.get(key.fingerprint) ?? [])),
  };
}

export async function getKeyDetail(
  store: KeyserverStore,
  fingerprintInput: string,
): Promise<{ key: KeyRow; view: KeySummaryView; verifiedUids: UidRow[] } | null> {
  const fingerprint = normalizeFingerprint(fingerprintInput);
  if (fingerprint === null) return null;
  const key = await store.getKey(fingerprint);
  if (!key) return null;
  const verifiedUids = await store.getVerifiedUids(fingerprint);
  return { key, view: buildKeyView(key, verifiedUids), verifiedUids };
}

export interface UploadContext {
  store: KeyserverStore;
  config: Config;
  origin: string;
  now: number;
}

function packetIdentity(packet: { tag: number; body: Uint8Array }): string {
  return `${packet.tag}:${bytesToHex(packet.body)}`;
}

function countPackets(binary: Uint8Array): Map<string, number> {
  const counts = new Map<string, number>();
  for (const packet of parsePackets(binary)) {
    const id = packetIdentity(packet);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Existing key material is append-only for public uploads: an update may add
 * signatures (for example a revocation signature) but must never remove
 * existing packets or add UIDs/subkeys outside a verified self-certification.
 */
function validateKeyUpdate(existingBinary: Uint8Array, incomingBinary: Uint8Array): void {
  const existing = countPackets(existingBinary);
  const incoming = countPackets(incomingBinary);
  for (const [id, count] of existing) {
    if ((incoming.get(id) ?? 0) < count) {
      throw new AppError(
        409,
        "key_update_conflict",
        "An update cannot remove packets or signatures from an existing key.",
      );
    }
  }
  for (const [id, count] of incoming) {
    const existingCount = existing.get(id) ?? 0;
    if (count <= existingCount) continue;
    const tag = Number(id.slice(0, id.indexOf(":")));
    if (tag !== TAG_SIGNATURE) {
      throw new AppError(
        409,
        "key_update_conflict",
        "An update to an existing key may only add signature packets.",
      );
    }
  }
}

export async function processUpload(
  input: string | Uint8Array,
  context: UploadContext,
): Promise<UploadResult> {
  const { store, config, origin, now } = context;
  let parsed;
  try {
    parsed = await parsePublicKey(input, { maxBytes: config.maxKeyBytes });
  } catch (cause) {
    if (cause instanceof OpenPgpError) {
      const status = cause.code === "key_too_large" ? 413 : 400;
      throw new AppError(status, cause.code, cause.message);
    }
    throw cause;
  }

  const existing = await store.getKey(parsed.fingerprint);
  if (existing) {
    validateKeyUpdate(existing.key_material, parsed.binary);
  }
  const existingUids = existing ? await store.getAllUids(parsed.fingerprint) : [];
  const existingByUid = new Map(existingUids.map((row) => [row.uid, row]));
  const liveChallenges = existing
    ? await store.liveChallengeEmails(parsed.fingerprint, now)
    : new Set<string>();

  // One challenge per distinct email address that still needs verification;
  // do not resend while an unexpired challenge is already pending.
  const pendingEmails = new Map<string, string>();
  for (const uid of parsed.uids) {
    if (uid.email === null) continue;
    const current = existingByUid.get(uid.uid);
    if (current?.verified === 1) continue;
    if (liveChallenges.has(uid.email.toLowerCase())) continue;
    if (!pendingEmails.has(uid.email)) pendingEmails.set(uid.email, uid.uid);
  }

  const generated: Array<{
    email: string;
    uid: string;
    token: string;
    tokenHash: string;
    expiresAt: number;
    url: string;
  }> = [];
  for (const [email, uid] of pendingEmails) {
    const token = generateVerificationToken();
    const tokenHash = await hashVerificationToken(token);
    generated.push({
      email,
      uid,
      token,
      tokenHash,
      expiresAt: now + VERIFICATION_TOKEN_TTL_SECONDS,
      url: `${origin}/verify?token=${token}`,
    });
  }

  const saved = await store.saveUpload({
    key: {
      fingerprint: parsed.fingerprint,
      keyId: parsed.keyId,
      version: parsed.version,
      algorithm: parsed.algorithm,
      createdAt: parsed.createdAt,
      keyMaterial: parsed.binary,
    },
    uids: parsed.uids,
    challenges: generated.map((item) => ({
      tokenHash: item.tokenHash,
      email: item.email,
      uid: item.uid,
      expiresAt: item.expiresAt,
    })),
    now,
  });

  const key = await store.getKey(parsed.fingerprint);
  if (!key) {
    throw new Error("Saved key could not be read back");
  }

  const mailConfigured = config.emailBinding !== null && config.emailFrom !== null;
  const devTokens =
    config.allowDevTokens && config.emailBinding === null && config.publicOrigin === null;
  let sent = 0;
  let failed = 0;
  const failedTokenHashes: string[] = [];
  const challenges: UploadChallenge[] = [];
  for (const item of generated) {
    let delivered = false;
    if (mailConfigured) {
      const message = buildVerificationEmail({
        to: item.email,
        fingerprint: parsed.fingerprint,
        verifyUrl: item.url,
        serviceName: config.serviceName,
        tokenTtlHours: VERIFICATION_TOKEN_TTL_SECONDS / 3600,
      });
      delivered = await sendVerificationEmail(config.emailBinding, config.emailFrom, message);
      if (delivered) sent++;
      else {
        failed++;
        failedTokenHashes.push(item.tokenHash);
      }
    }
    challenges.push({ email: item.email, uid: item.uid, token: item.token, url: item.url, sent: delivered });
  }

  // A challenge whose mail could not be delivered is removed so the next
  // publish attempt can retry instead of waiting for expiry.
  await store.deleteChallengesByTokenHashes(failedTokenHashes);

  let mail: MailStatus;
  if (challenges.length === 0) mail = "not_needed";
  else if (!mailConfigured) mail = "unconfigured";
  else if (failed === 0) mail = "sent";
  else if (sent === 0) mail = "failed";
  else mail = "partial";

  const allUids = await store.getAllUids(parsed.fingerprint);
  const allByUid = new Map(allUids.map((row) => [row.uid, row]));
  const verifiedUids = allUids.filter((row) => row.verified === 1);

  const uidViews = parsed.uids.map((uid: ParsedUid) => {
    const row = allByUid.get(uid.uid);
    return {
      uid: uid.uid,
      name: uid.name,
      email: uid.email,
      verified: row?.verified === 1,
      primary: row?.is_primary === 1,
    };
  });

  return {
    created: saved.created,
    key,
    view: buildKeyView(key, verifiedUids),
    uids: uidViews,
    challenges,
    verification: {
      emails: [...pendingEmails.keys()],
      challenges: challenges.length,
      mail,
      mailConfigured,
      sent,
      failed,
      devTokens,
    },
  };
}

export async function verifyToken(
  tokenInput: unknown,
  store: KeyserverStore,
  now: number,
): Promise<VerifyResult> {
  const token = normalizeVerificationToken(tokenInput);
  if (token === null) {
    return {
      ok: false,
      status: 400,
      code: "invalid_token",
      message: "That verification token is not valid. Use the full link from the verification email.",
    };
  }
  const tokenHash = await hashVerificationToken(token);
  const outcome = await store.consumeVerificationToken(tokenHash, now);
  if (outcome.outcome === "verified") {
    return {
      ok: true,
      fingerprint: outcome.fingerprint,
      keyId: outcome.keyId,
      email: outcome.email,
      uids: outcome.uids,
    };
  }
  if (outcome.outcome === "expired") {
    return {
      ok: false,
      status: 400,
      code: "token_expired",
      message: "This verification link has expired. Publish your key again to get a new link.",
    };
  }
  if (outcome.outcome === "used") {
    return {
      ok: false,
      status: 400,
      code: "token_used",
      message: "This verification link was already used. Each link works once.",
    };
  }
  return {
    ok: false,
    status: 404,
    code: "invalid_token",
    message: "That verification link was not found. Check the full link from your email, or publish your key again.",
  };
}
