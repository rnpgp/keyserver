import type { D1DatabaseLike, D1PreparedStatementLike, D1Result } from "./d1";
import type { ParsedUid } from "./opengp/parse";

/**
 * The store is the only module containing SQL. All values are passed through
 * bound parameters; no user input is interpolated into SQL text.
 */

export interface KeyRow {
  fingerprint: string;
  key_id: string;
  version: number;
  algorithm: number;
  created_at: number;
  key_material: Uint8Array;
  uploaded_at: number;
  updated_at: number;
}

export interface UidRow {
  fingerprint: string;
  uid: string;
  email: string | null;
  name: string | null;
  verified: number;
  verified_at: number | null;
  is_primary: number;
  created_at: number;
}

export interface KeyInsert {
  fingerprint: string;
  keyId: string;
  version: number;
  algorithm: number;
  createdAt: number;
  keyMaterial: Uint8Array;
}

export interface ChallengeInsert {
  tokenHash: string;
  email: string;
  uid: string;
  expiresAt: number;
}

export interface SaveUploadInput {
  key: KeyInsert;
  uids: ParsedUid[];
  challenges: ChallengeInsert[];
  now: number;
}

export interface SaveUploadResult {
  created: boolean;
}

export interface VerifiedUidSummary {
  uid: string;
  name: string | null;
  email: string | null;
}

export type ConsumeTokenOutcome =
  | {
      outcome: "verified";
      fingerprint: string;
      email: string;
      keyId: string;
      uids: VerifiedUidSummary[];
    }
  | { outcome: "unknown" | "expired" | "used" };

export interface StatsRow {
  keys: number;
  verified_uids: number;
}

interface RawKeyRow {
  fingerprint: string;
  key_id: string;
  version: number;
  algorithm: number;
  created_at: number;
  key_material: unknown;
  uploaded_at: number;
  updated_at: number;
}

interface RawUidRow {
  fingerprint: string;
  uid: string;
  email: string | null;
  name: string | null;
  verified: number;
  verified_at: number | null;
  is_primary: number;
  created_at: number;
}

interface RawChallengeRow {
  id: number;
  token_hash: string;
  fingerprint: string;
  email: string;
  uid: string;
  expires_at: number;
  consumed_at: number | null;
  created_at: number;
}

const KEY_COLUMNS =
  "fingerprint, key_id, version, algorithm, created_at, key_material, uploaded_at, updated_at";
const UID_COLUMNS = "fingerprint, uid, email, name, verified, verified_at, is_primary, created_at";

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
    return Uint8Array.from(value as number[]);
  }
  if (typeof value === "string") {
    // Defensive: some SQLite bindings surface BLOBs as base64-free binary strings.
    const out = new Uint8Array(value.length);
    for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i) & 0xff;
    return out;
  }
  throw new Error("Unexpected value type for BLOB column");
}

function mapKeyRow(row: RawKeyRow): KeyRow {
  return {
    fingerprint: String(row.fingerprint),
    key_id: String(row.key_id),
    version: Number(row.version),
    algorithm: Number(row.algorithm),
    created_at: Number(row.created_at),
    key_material: toBytes(row.key_material),
    uploaded_at: Number(row.uploaded_at),
    updated_at: Number(row.updated_at),
  };
}

function mapUidRow(row: RawUidRow): UidRow {
  return {
    fingerprint: String(row.fingerprint),
    uid: String(row.uid),
    email: row.email === null ? null : String(row.email),
    name: row.name === null ? null : String(row.name),
    verified: Number(row.verified),
    verified_at: row.verified_at === null ? null : Number(row.verified_at),
    is_primary: Number(row.is_primary),
    created_at: Number(row.created_at),
  };
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export class KeyserverStore {
  constructor(private readonly db: D1DatabaseLike) {}

  private async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.db.prepare(sql).bind(...params).all<T>();
    return result.results;
  }

  private async first<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const row = await this.db.prepare(sql).bind(...params).first<T>();
    return row ?? undefined;
  }

  async stats(): Promise<StatsRow> {
    const keys = await this.first<{ count: number }>("SELECT COUNT(*) AS count FROM keys");
    const verified = await this.first<{ count: number }>(
      "SELECT COUNT(*) AS count FROM uids WHERE verified = 1",
    );
    return {
      keys: Number(keys?.count ?? 0),
      verified_uids: Number(verified?.count ?? 0),
    };
  }

  async getKey(fingerprint: string): Promise<KeyRow | undefined> {
    const row = await this.first<RawKeyRow>(
      `SELECT ${KEY_COLUMNS} FROM keys WHERE fingerprint = ?`,
      [fingerprint],
    );
    return row ? mapKeyRow(row) : undefined;
  }

  async getAllUids(fingerprint: string): Promise<UidRow[]> {
    const rows = await this.all<RawUidRow>(
      `SELECT ${UID_COLUMNS} FROM uids WHERE fingerprint = ? ORDER BY is_primary DESC, id ASC`,
      [fingerprint],
    );
    return rows.map(mapUidRow);
  }

  async getVerifiedUids(fingerprint: string): Promise<UidRow[]> {
    const rows = await this.all<RawUidRow>(
      `SELECT ${UID_COLUMNS} FROM uids
       WHERE fingerprint = ? AND verified = 1
       ORDER BY is_primary DESC, id ASC`,
      [fingerprint],
    );
    return rows.map(mapUidRow);
  }

  async getVerifiedUidsForKeys(fingerprints: string[]): Promise<Map<string, UidRow[]>> {
    const map = new Map<string, UidRow[]>();
    if (fingerprints.length === 0) return map;
    const placeholders = fingerprints.map(() => "?").join(", ");
    const rows = await this.all<RawUidRow>(
      `SELECT ${UID_COLUMNS} FROM uids
       WHERE fingerprint IN (${placeholders}) AND verified = 1
       ORDER BY is_primary DESC, id ASC`,
      fingerprints,
    );
    for (const row of rows) {
      const mapped = mapUidRow(row);
      const list = map.get(mapped.fingerprint);
      if (list) list.push(mapped);
      else map.set(mapped.fingerprint, [mapped]);
    }
    return map;
  }

  async searchByFingerprintPrefix(prefix: string, limit: number): Promise<KeyRow[]> {
    const pattern = `${escapeLike(prefix)}%`;
    const rows = await this.all<RawKeyRow>(
      `SELECT ${KEY_COLUMNS} FROM keys
       WHERE fingerprint LIKE ? ESCAPE '\\' OR key_id LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC, fingerprint ASC
       LIMIT ?`,
      [pattern, pattern, limit],
    );
    return rows.map(mapKeyRow);
  }

  async searchByVerifiedEmail(email: string, limit: number): Promise<KeyRow[]> {
    const rows = await this.all<RawKeyRow>(
      `SELECT k.fingerprint, k.key_id, k.version, k.algorithm, k.created_at, k.key_material,
              k.uploaded_at, k.updated_at
       FROM keys k
       WHERE EXISTS (
         SELECT 1 FROM uids u
         WHERE u.fingerprint = k.fingerprint AND u.verified = 1 AND u.email = ?
       )
       ORDER BY k.updated_at DESC, k.fingerprint ASC
       LIMIT ?`,
      [email, limit],
    );
    return rows.map(mapKeyRow);
  }

  async searchByVerifiedName(term: string, limit: number): Promise<KeyRow[]> {
    const pattern = `%${escapeLike(term.toLowerCase())}%`;
    const rows = await this.all<RawKeyRow>(
      `SELECT k.fingerprint, k.key_id, k.version, k.algorithm, k.created_at, k.key_material,
              k.uploaded_at, k.updated_at
       FROM keys k
       WHERE EXISTS (
         SELECT 1 FROM uids u
         WHERE u.fingerprint = k.fingerprint AND u.verified = 1
           AND (u.uid_lower LIKE ? ESCAPE '\\' OR COALESCE(u.name_lower, '') LIKE ? ESCAPE '\\')
       )
       ORDER BY k.updated_at DESC, k.fingerprint ASC
       LIMIT ?`,
      [pattern, pattern, limit],
    );
    return rows.map(mapKeyRow);
  }

  async listVerifiedFingerprints(limit: number): Promise<string[]> {
    const rows = await this.all<{ fingerprint: string }>(
      `SELECT DISTINCT k.fingerprint
       FROM keys k JOIN uids u ON u.fingerprint = k.fingerprint
       WHERE u.verified = 1
       ORDER BY k.fingerprint ASC
       LIMIT ?`,
      [limit],
    );
    return rows.map((row) => String(row.fingerprint));
  }

  async saveUpload(input: SaveUploadInput): Promise<SaveUploadResult> {
    const existing = await this.getKey(input.key.fingerprint);
    const existingUids = existing ? await this.getAllUids(input.key.fingerprint) : [];
    const existingUidSet = new Set(existingUids.map((row) => row.uid));
    let hasPrimary = existingUids.some((row) => row.is_primary === 1);

    const statements: D1PreparedStatementLike[] = [];
    const { key } = input;
    statements.push(
      this.db
        .prepare(
          `INSERT INTO keys (fingerprint, key_id, version, algorithm, created_at, key_material, uploaded_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(fingerprint) DO UPDATE SET
             key_id = excluded.key_id,
             version = excluded.version,
             algorithm = excluded.algorithm,
             created_at = excluded.created_at,
             key_material = excluded.key_material,
             updated_at = excluded.updated_at`,
        )
        .bind(
          key.fingerprint,
          key.keyId,
          key.version,
          key.algorithm,
          key.createdAt,
          key.keyMaterial,
          input.now,
          input.now,
        ),
    );

    for (const uid of input.uids) {
      if (existingUidSet.has(uid.uid)) continue;
      let isPrimary = 0;
      if (!hasPrimary) {
        isPrimary = 1;
        hasPrimary = true;
      }
      statements.push(
        this.db
          .prepare(
            `INSERT INTO uids (fingerprint, uid, uid_lower, email, name, name_lower, verified, verified_at, is_primary, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
             ON CONFLICT(fingerprint, uid) DO NOTHING`,
          )
          .bind(
            key.fingerprint,
            uid.uid,
            uid.uid.toLowerCase(),
            uid.email,
            uid.name,
            (uid.name ?? "").toLowerCase(),
            isPrimary,
            input.now,
          ),
      );
    }

    statements.push(
      this.db
        .prepare(
          `DELETE FROM verification_challenges
           WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at <= ?)`,
        )
        .bind(input.now, input.now - 7 * 24 * 60 * 60),
    );

    for (const challenge of input.challenges) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO verification_challenges
               (token_hash, fingerprint, email, uid, expires_at, consumed_at, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?)`,
          )
          .bind(
            challenge.tokenHash,
            key.fingerprint,
            challenge.email,
            challenge.uid,
            challenge.expiresAt,
            input.now,
          ),
      );
    }

    await this.db.batch(statements);
    return { created: existing === undefined };
  }

  async liveChallengeEmails(fingerprint: string, now: number): Promise<Set<string>> {
    const rows = await this.all<{ email: string }>(
      `SELECT DISTINCT email FROM verification_challenges
       WHERE fingerprint = ? AND consumed_at IS NULL AND expires_at > ?`,
      [fingerprint, now],
    );
    return new Set(rows.map((row) => String(row.email).toLowerCase()));
  }

  async deleteChallengesByTokenHashes(tokenHashes: string[]): Promise<void> {
    if (tokenHashes.length === 0) return;
    const statements = tokenHashes.map((hash) =>
      this.db.prepare("DELETE FROM verification_challenges WHERE token_hash = ?").bind(hash),
    );
    await this.db.batch(statements);
  }

  async consumeVerificationToken(tokenHash: string, now: number): Promise<ConsumeTokenOutcome> {
    const row = await this.first<RawChallengeRow>(
      `SELECT id, token_hash, fingerprint, email, uid, expires_at, consumed_at, created_at
       FROM verification_challenges WHERE token_hash = ?`,
      [tokenHash],
    );
    if (!row) return { outcome: "unknown" };
    if (row.consumed_at !== null) return { outcome: "used" };
    if (Number(row.expires_at) <= now) return { outcome: "expired" };

    const updateChallenge = this.db
      .prepare(
        `UPDATE verification_challenges
         SET consumed_at = ?
         WHERE id = ? AND consumed_at IS NULL AND expires_at > ?`,
      )
      .bind(now, row.id, now);
    const updateUids = this.db
      .prepare(
        `UPDATE uids
         SET verified = 1, verified_at = ?
         WHERE fingerprint = ? AND email = ? AND verified = 0`,
      )
      .bind(now, row.fingerprint, row.email);
    const results: D1Result[] = await this.db.batch([updateChallenge, updateUids]);
    const changed = Number(results[0]?.meta?.changes ?? 0);
    if (changed !== 1) {
      const fresh = await this.first<RawChallengeRow>(
        "SELECT id, token_hash, fingerprint, email, uid, expires_at, consumed_at, created_at FROM verification_challenges WHERE token_hash = ?",
        [tokenHash],
      );
      if (!fresh) return { outcome: "unknown" };
      if (fresh.consumed_at !== null) return { outcome: "used" };
      if (Number(fresh.expires_at) <= now) return { outcome: "expired" };
      return { outcome: "used" };
    }

    const key = await this.getKey(row.fingerprint);
    const uidRows = await this.all<{ uid: string; name: string | null; email: string | null }>(
      `SELECT uid, name, email FROM uids
       WHERE fingerprint = ? AND email = ?
       ORDER BY is_primary DESC, id ASC`,
      [row.fingerprint, row.email],
    );
    return {
      outcome: "verified",
      fingerprint: row.fingerprint,
      email: row.email,
      keyId: key?.key_id ?? "",
      uids: uidRows.map((uid) => ({
        uid: String(uid.uid),
        name: uid.name === null ? null : String(uid.name),
        email: uid.email === null ? null : String(uid.email),
      })),
    };
  }

  async deleteKey(fingerprint: string): Promise<boolean> {
    const existing = await this.getKey(fingerprint);
    if (!existing) return false;
    await this.db.batch([
      this.db.prepare("DELETE FROM verification_challenges WHERE fingerprint = ?").bind(fingerprint),
      this.db.prepare("DELETE FROM uids WHERE fingerprint = ?").bind(fingerprint),
      this.db.prepare("DELETE FROM keys WHERE fingerprint = ?").bind(fingerprint),
    ]);
    return true;
  }
}
