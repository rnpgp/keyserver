export interface D1ResultMeta {
  changes?: number;
  last_row_id?: number;
  [key: string]: unknown;
}

export interface D1Result<T = unknown> {
  results?: T[];
  success?: boolean;
  meta?: D1ResultMeta;
}

/**
 * Minimal structural subset of the Cloudflare D1 prepared statement API.
 * The Worker's real D1 binding and the node:sqlite test adapter both satisfy it.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  exec(sql: string): Promise<unknown>;
  batch(statements: D1PreparedStatementLike[]): Promise<D1Result[]>;
}
