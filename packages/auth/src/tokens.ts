import { jwtVerify, SignJWT } from "jose";

/**
 * Signed tokens (JWT, HS256).
 *
 *  - "api": identifies a user to the REST API. The browser keeps it in an HttpOnly cookie;
 *    evaluation clients send the same kind of token as a Bearer header.
 *  - "realtime": short-lived, used only to open a board's WebSocket. The page has to be able
 *    to read this one, so it can't be used on the API.
 *
 * A token says who somebody is and never what they may do. Roles are read from the
 * database, so changing a role takes effect without issuing a new token.
 */
export type TokenUse = "api" | "realtime";

export interface TokenUser {
  id: string;
  name: string;
}

const ISSUER = "mirro";
const key = (secret: string) => new TextEncoder().encode(secret);

export function issueToken(
  secret: string,
  user: TokenUser,
  use: TokenUse,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(use)
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
    .sign(key(secret));
}

/** Returns null for anything that isn't a valid, unexpired token of an accepted kind. */
export async function readToken(
  secret: string,
  token: string,
  accepted: TokenUse[],
): Promise<TokenUser | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: ISSUER,
      audience: accepted,
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string" || typeof payload["name"] !== "string") return null;
    return { id: payload.sub, name: payload["name"] };
  } catch {
    return null;
  }
}
