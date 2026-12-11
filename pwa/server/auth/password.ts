import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Password hashing with scrypt from Node's crypto module. Parameters follow OWASP's scrypt guidance
// (N = 2^15, r = 8, p = 3, about 32 MiB of memory per hash). The stored form records its own parameters, so they can
// be raised later without invalidating existing hashes.
//
// Format: scrypt$<N>$<r>$<p>$<salt base64url>$<hash base64url>

const keyLength = 32;
export const defaultParameters = { N: 2 ** 15, r: 8, p: 3 } as const;

function derive(password: string, salt: Buffer, N: number, r: number, p: number) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLength, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string, parameters = defaultParameters) {
  if (password.length < 12) throw new Error("Use a password of at least 12 characters.");
  const salt = randomBytes(16);
  const { N, r, p } = parameters;
  const key = await derive(password, salt, N, r, p);
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

/** Parses a stored hash. Returns undefined when it is malformed or its parameters are unsafe. */
export function parseHash(stored: string) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return undefined;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isInteger) || N < 2 ** 14 || N > 2 ** 20 || (N & (N - 1)) !== 0 || r < 8 || r > 32 || p < 1 || p > 16) {
    return undefined;
  }
  const salt = Buffer.from(parts[4], "base64url");
  const key = Buffer.from(parts[5], "base64url");
  if (salt.length < 16 || key.length !== keyLength) return undefined;
  return { N, r, p, salt, key };
}

/** Constant-time comparison of a password with a stored hash. A malformed hash never verifies. */
export async function verifyPassword(password: string, stored: string) {
  const parsed = parseHash(stored);
  if (!parsed || password.length === 0 || password.length > 1024) return false;
  const key = await derive(password, parsed.salt, parsed.N, parsed.r, parsed.p);
  return timingSafeEqual(key, parsed.key);
}
