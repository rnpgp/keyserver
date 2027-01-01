import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { D1DatabaseLike, D1PreparedStatementLike, D1Result } from "../src/d1";
import type { EmailBindingLike, EmailMessageLike, Env } from "../src/env";
import { createApp, type App } from "../src/app";
import { toArrayBuffer } from "../src/opengp/bytes";

type SqliteStatement = ReturnType<DatabaseSync["prepare"]>;

function normalizeBind(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "string") return value;
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return String(value);
}

class SqliteStatementHandle implements D1PreparedStatementLike {
  constructor(
    private readonly statement: SqliteStatement,
    private readonly params: SQLInputValue[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatementLike {
    return new SqliteStatementHandle(this.statement, values.map(normalizeBind));
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    return { results: this.statement.all(...this.params) as T[] };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.statement.get(...this.params) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    if (column !== undefined) return (row[column] as T) ?? null;
    return row as T;
  }

  async run(): Promise<D1Result> {
    const result = this.statement.run(...this.params);
    return {
      success: true,
      results: [],
      meta: {
        changes: Number(result.changes),
        last_row_id: Number(result.lastInsertRowid),
      },
    };
  }
}

/** Real thin D1-shaped adapter over Node's built-in node:sqlite. */
export class SqliteAsD1 implements D1DatabaseLike {
  constructor(readonly db: DatabaseSync) {}

  prepare(sql: string): D1PreparedStatementLike {
    return new SqliteStatementHandle(this.db.prepare(sql));
  }

  async exec(sql: string): Promise<unknown> {
    this.db.exec(sql);
    return undefined;
  }

  async batch(statements: D1PreparedStatementLike[]): Promise<D1Result[]> {
    this.db.exec("BEGIN");
    try {
      const results: D1Result[] = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      this.db.exec("COMMIT");
      return results;
    } catch (cause) {
      this.db.exec("ROLLBACK");
      throw cause;
    }
  }
}

const MIGRATIONS_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "..", "migrations");
const FIXTURES_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");

export function applyMigrations(db: DatabaseSync): void {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
}

export const ORIGIN = "https://keys.example";

export const ALICE_FP = "73EDCC9119AFC8E2DBBDCDE50451409669FFDE3C";
export const ALICE_KEY_ID = "0451409669FFDE3C";
export const BASIL_FP = "D143811973B85E26B134B7A00B2B09F7D7EA6E0E";
export const BASIL_KEY_ID = "0B2B09F7D7EA6E0E";

export function readFixture(name: "alice-pub.asc" | "basil-pub.asc" | "v6-pub.asc" | "revoked-pub.asc"): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf8");
}

export function fixtureBytes(name: "alice-pub.asc" | "basil-pub.asc" | "v6-pub.asc" | "revoked-pub.asc"): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURES_DIR, name)));
}

/** Records outbound verification mail for tests of the Email binding path. */
export class RecordingEmailBinding implements EmailBindingLike {
  readonly messages: EmailMessageLike[] = [];
  shouldFail = false;

  async send(message: EmailMessageLike): Promise<unknown> {
    if (this.shouldFail) throw new Error("simulated mail failure");
    this.messages.push(message);
    return undefined;
  }
}

export interface HarnessOptions {
  env?: Partial<Omit<Env, "DB">>;
  without?: Array<keyof Env>;
}

export interface TestHarness {
  db: DatabaseSync;
  d1: SqliteAsD1;
  env: Env;
  app: App;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  json<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<{ response: Response; body: T }>;
  exec(sql: string, ...params: SQLInputValue[]): void;
  query<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[];
  close(): void;
}

export function createHarness(options: HarnessOptions = {}): TestHarness {
  const db = new DatabaseSync(":memory:");
  applyMigrations(db);
  const d1 = new SqliteAsD1(db);
  const env: Env = {
    DB: d1,
    OPS_TOKEN: "ops-secret-token",
    ALLOW_DEV_TOKENS: "true",
    ...options.env,
  };
  for (const key of options.without ?? []) {
    delete env[key];
  }
  const app = createApp(env);
  const fetch = (path: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(path, ORIGIN);
    return app.fetch(new Request(url, init));
  };
  const json = async <T = Record<string, unknown>>(
    path: string,
    init?: RequestInit,
  ): Promise<{ response: Response; body: T }> => {
    const response = await fetch(path, init);
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(`Expected JSON from ${path} (${response.status}), got: ${text.slice(0, 200)}`);
    }
    return { response, body: body as T };
  };
  const exec = (sql: string, ...params: SQLInputValue[]): void => {
    db.prepare(sql).run(...params);
  };
  const query = <T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[] => {
    return db.prepare(sql).all(...params) as T[];
  };
  return { db, d1, env, app, fetch, json, exec, query, close: () => db.close() };
}

export interface UploadBody {
  created: boolean;
  status: string;
  fingerprint: string;
  key_id: string;
  version: number;
  algorithm: number;
  algorithm_name: string;
  algorithm_source: string | null;
  created_at: number;
  uids: Array<{
    uid: string;
    name: string | null;
    email: string | null;
    verified: boolean;
    primary: boolean;
  }>;
  downloads: { asc: string; gpg: string };
  url: string;
  verification: {
    required: boolean;
    emails: string[];
    challenges: number;
    mail: string;
    mail_available: boolean;
    sent: number;
    failed: number;
    dev_tokens: boolean;
  };
  verification_token?: string;
  verification_url?: string;
  verifications?: Array<{ email: string; token: string; url: string }>;
}

export function jsonInit(body: unknown, method = "POST"): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function uploadArmoredInit(armored: string, contentType = "text/plain"): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": contentType },
    body: armored,
  };
}

export function verifyFormInit(token: string, method = "POST"): RequestInit {
  return {
    method,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  };
}

export function uploadBinaryInit(binary: Uint8Array): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: toArrayBuffer(binary),
  };
}

/** Uploads the alice fixture and returns its parsed API response. */
export async function uploadAlice(harness: TestHarness): Promise<UploadBody> {
  const { response, body } = await harness.json<UploadBody>(
    "/api/keys",
    uploadArmoredInit(readFixture("alice-pub.asc")),
  );
  if (response.status !== 201) {
    throw new Error(`Expected 201 uploading alice, got ${response.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

export async function verifyWithToken(
  harness: TestHarness,
  token: string,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  return harness.json("/api/verify", jsonInit({ token }));
}
