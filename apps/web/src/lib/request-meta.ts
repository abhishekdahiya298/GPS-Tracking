import { ValidationError } from "./errors";
import { hasNulChar, NUL_MESSAGE } from "./text-input";

/** Client metadata for audit entries. Caddy is the only ingress and sets X-Forwarded-For. */
export function requestMeta(request: Request) {
  return {
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
    userAgent: request.headers.get("user-agent")
  };
}

/**
 * Parses a JSON body, mapping malformed JSON to null (caller turns it into a 400). Text holding a
 * NUL character (Postgres can't store it) is refused here with a plain 400 for every route (bugs-edge E-02).
 */
export async function readJson(request: Request): Promise<unknown> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (hasNulChar(body)) throw new ValidationError(NUL_MESSAGE);
  return body;
}
