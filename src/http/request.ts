import { AppError } from "../domain/errors";
import { concatBytes } from "../opengp/bytes";

/** Lowercased MIME type without parameters, e.g. "application/json". */
export function requestMediaType(request: Request): string {
  const header = request.headers.get("content-type");
  if (!header) return "";
  return header.split(";")[0]!.trim().toLowerCase();
}

/** Reads a request body with a hard byte cap. Throws 413 when exceeded. */
export async function readBodyBytes(
  request: Request,
  limit: number,
  tooLargeCode = "payload_too_large",
): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (Number.isFinite(parsed) && parsed > limit) {
      throw new AppError(413, tooLargeCode, tooLargeMessage(tooLargeCode));
    }
  }
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) {
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new AppError(413, tooLargeCode, tooLargeMessage(tooLargeCode));
      }
      chunks.push(value);
    }
  }
  return concatBytes(chunks);
}

function tooLargeMessage(code: string): string {
  if (code === "key_too_large") return "The key is larger than the configured size limit.";
  return "The request body is larger than the allowed size.";
}

export async function readBodyText(
  request: Request,
  limit: number,
  tooLargeCode = "payload_too_large",
): Promise<string> {
  const bytes = await readBodyBytes(request, limit, tooLargeCode);
  return new TextDecoder().decode(bytes);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
