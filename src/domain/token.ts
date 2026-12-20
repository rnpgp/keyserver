import { bytesToHex } from "../opengp/bytes";

export const VERIFICATION_TOKEN_BYTES = 32;
export const VERIFICATION_TOKEN_TTL_SECONDS = 24 * 60 * 60;

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** Generates a random 32-byte verification token as 64 lowercase hex characters. */
export function generateVerificationToken(): string {
  const bytes = new Uint8Array(VERIFICATION_TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/** Normalizes user-provided token text; returns null when the shape is not a token. */
export function normalizeVerificationToken(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (input.length > 256) return null;
  const token = input.trim().toLowerCase();
  return TOKEN_PATTERN.test(token) ? token : null;
}

/** SHA-256 hash of a token as lowercase hex. Only this hash is stored. */
export async function hashVerificationToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return bytesToHex(new Uint8Array(digest));
}

/** Constant-time-ish comparison of two strings by comparing fixed-length digests. */
export async function secureCompare(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i]! ^ bb[i]!;
  return diff === 0 && a.length === b.length;
}
