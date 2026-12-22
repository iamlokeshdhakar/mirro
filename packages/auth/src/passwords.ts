import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// scrypt ships with Node, is memory-hard, and needs no native package.
// OWASP's recommended strength (N=2^17, r=8, p=1) uses 128 MB for each hash; 2^15 with
// p=3 is their equivalent at 32 MB, which fits a small host.
const PARAMS = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, PARAMS, (error, derived) =>
      error ? reject(error) : resolve(derived),
    ),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, salt, hash] = (stored ?? "").split("$");
  if (scheme !== "scrypt" || !salt || !hash) {
    // Do the same work for an unknown email, so timing doesn't reveal who has an account.
    await derive(password, randomBytes(16));
    return false;
  }
  return timingSafeEqual(
    await derive(password, Buffer.from(salt, "base64url")),
    Buffer.from(hash, "base64url"),
  );
}
