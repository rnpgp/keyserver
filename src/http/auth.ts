import { secureCompare } from "../domain/token";

/**
 * Verifies the `Authorization: Bearer <token>` header against OPS_TOKEN.
 * Fails closed: an unset OPS_TOKEN never authorizes any request.
 */
export async function isAuthorizedOps(request: Request, opsToken: string | null): Promise<boolean> {
  if (opsToken === null || opsToken.length === 0) return false;
  const header = request.headers.get("authorization");
  if (header === null) return false;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return false;
  return secureCompare(match[1]!, opsToken);
}
