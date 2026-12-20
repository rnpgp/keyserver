import type { D1DatabaseLike } from "./d1";
import { DEFAULT_MAX_KEY_BYTES } from "./opengp/parse";

export interface EmailMessageLike {
  from: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

/** Structural subset of the Cloudflare Email Service send_email binding. */
export interface EmailBindingLike {
  send(message: EmailMessageLike): Promise<unknown>;
}

export interface Env {
  DB: D1DatabaseLike;
  OPS_TOKEN?: string;
  ALLOW_DEV_TOKENS?: string;
  EMAIL?: EmailBindingLike;
  EMAIL_FROM?: string;
  SERVICE_NAME?: string;
  MAX_KEY_BYTES?: string;
  PUBLIC_ORIGIN?: string;
}

export interface Config {
  serviceName: string;
  opsToken: string | null;
  allowDevTokens: boolean;
  emailBinding: EmailBindingLike | null;
  emailFrom: string | null;
  maxKeyBytes: number;
  publicOrigin: string | null;
}

export const DEFAULT_SERVICE_NAME = "keys.rnpgp.org";
export const MIN_MAX_KEY_BYTES = 1024;
export const HARD_MAX_KEY_BYTES = 10 * 1024 * 1024;

function parseBoolean(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

function parseMaxKeyBytes(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DEFAULT_MAX_KEY_BYTES;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < MIN_MAX_KEY_BYTES) return DEFAULT_MAX_KEY_BYTES;
  return Math.min(parsed, HARD_MAX_KEY_BYTES);
}

function parsePublicOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== "https:") && (url.protocol !== "http:")) return null;
    if (url.username || url.password || (url.pathname !== "/") || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function loadConfig(env: Env): Config {
  const serviceName = env.SERVICE_NAME?.trim() || DEFAULT_SERVICE_NAME;
  const opsToken = env.OPS_TOKEN !== undefined && env.OPS_TOKEN.length > 0 ? env.OPS_TOKEN : null;
  const emailFrom = env.EMAIL_FROM?.trim() ? env.EMAIL_FROM.trim() : null;
  return {
    serviceName,
    opsToken,
    allowDevTokens: parseBoolean(env.ALLOW_DEV_TOKENS),
    emailBinding: env.EMAIL ?? null,
    emailFrom,
    maxKeyBytes: parseMaxKeyBytes(env.MAX_KEY_BYTES),
    publicOrigin: parsePublicOrigin(env.PUBLIC_ORIGIN),
  };
}
