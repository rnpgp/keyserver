import { normalizeEmail } from "../opengp/parse";

export const SEARCH_RESULT_LIMIT = 50;
export const MAX_SEARCH_QUERY_LENGTH = 200;

export type SearchMode = "fingerprint" | "email" | "name";

export interface NormalizedSearchQuery {
  raw: string;
  query: string;
  mode: SearchMode;
}

export type SearchQueryResult =
  | { ok: true; value: NormalizedSearchQuery }
  | { ok: false; code: "missing_query" | "invalid_query"; message: string };

const HEX_QUERY = /^[0-9a-fA-F]{4,64}$/;
const LONG_HEX = /^[0-9a-fA-F]{65,}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function normalizeFingerprint(input: string): string | null {
  const value = input.trim();
  return /^[0-9a-fA-F]{40}$/.test(value) || /^[0-9a-fA-F]{64}$/.test(value) ? value.toUpperCase() : null;
}

export function normalizeSearchQuery(input: string | null): SearchQueryResult {
  if (input === null) {
    return {
      ok: false,
      code: "missing_query",
      message: "Add a search term: a verified email address, name, fingerprint prefix, or key ID.",
    };
  }
  const raw = input.trim();
  if (raw.length === 0) {
    return {
      ok: false,
      code: "missing_query",
      message: "Add a search term: a verified email address, name, fingerprint prefix, or key ID.",
    };
  }
  if (raw.length > MAX_SEARCH_QUERY_LENGTH) {
    return {
      ok: false,
      code: "invalid_query",
      message: `Search terms are limited to ${MAX_SEARCH_QUERY_LENGTH} characters. Shorten the query and try again.`,
    };
  }
  if (CONTROL_CHARS.test(raw)) {
    return {
      ok: false,
      code: "invalid_query",
      message: "Search terms cannot contain control characters. Remove them and try again.",
    };
  }
  if (HEX_QUERY.test(raw)) {
    return { ok: true, value: { raw, query: raw.toUpperCase(), mode: "fingerprint" } };
  }
  if (LONG_HEX.test(raw)) {
    return {
      ok: false,
      code: "invalid_query",
      message: "Fingerprints are 40 or 64 hex characters. Enter a prefix of 4 to 64 hex characters, or search by name.",
    };
  }
  if (raw.includes("@")) {
    const email = normalizeEmail(raw);
    if (email === null) {
      return {
        ok: false,
        code: "invalid_query",
        message: "Enter an email address like name@example.org (no spaces or angle brackets).",
      };
    }
    return { ok: true, value: { raw, query: email, mode: "email" } };
  }
  return { ok: true, value: { raw, query: raw, mode: "name" } };
}
