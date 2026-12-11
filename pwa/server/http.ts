import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

// A deliberately small HTTP layer on node:http: routing, JSON bodies with a size limit, cookies, security headers,
// same-origin checks for state-changing requests and static files for the built app.

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type Context = {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  readonly client: string;
  readonly cookies: Readonly<Record<string, string>>;
  owner?: string;
};

export type Handler = (context: Context) => Promise<void> | void;
export type RouteOptions = { readonly auth: boolean; readonly mutation: boolean };

type Route = { method: string; parts: string[]; handler: Handler; options: RouteOptions };

export class Router {
  readonly #routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler, options: RouteOptions) {
    this.#routes.push({ method, parts: pattern.split("/").filter(Boolean), handler, options });
  }

  match(method: string, pathname: string) {
    const parts = pathname.split("/").filter(Boolean);
    let methodMismatch = false;
    for (const route of this.#routes) {
      if (route.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const matched = route.parts.every((part, index) => {
        if (part.startsWith(":")) {
          try {
            params[part.slice(1)] = decodeURIComponent(parts[index]);
            return true;
          } catch {
            return false;
          }
        }
        return part === parts[index];
      });
      if (!matched) continue;
      if (route.method !== method) {
        methodMismatch = true;
        continue;
      }
      return { route, params };
    }
    return methodMismatch ? "method" as const : undefined;
  }
}

export function parseCookies(header: string | undefined) {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name || name in cookies) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // Ignore cookies that are not valid URI components.
    }
  }
  return cookies;
}

export function setSecurityHeaders(res: ServerResponse, production: boolean) {
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "font-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (production) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(text);
}

export function sendError(res: ServerResponse, status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  sendJson(res, status, { error: { code, message, ...extra } });
}

/** Reads a JSON request body of at most `limit` bytes. Requires an application/json content type. */
export async function readJson(req: IncomingMessage, limit = 64 * 1024): Promise<unknown> {
  const type = req.headers["content-type"] ?? "";
  if (!/^application\/json(\s*;|$)/iu.test(type)) throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json.");
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "TOO_LARGE", "The request body is too large.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "TOO_LARGE", "The request body is too large.");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "BAD_JSON", "The request body is not valid JSON.");
  }
}

/**
 * Whether a state-changing request comes from this app's own pages. Browsers send Origin on every cross-origin and
 * same-origin POST, and Sec-Fetch-Site where supported. Together with SameSite=Strict session cookies and the JSON
 * content type, which forces a CORS preflight for cross-origin pages, this blocks cross-site request forgery.
 */
export function isSameOrigin(req: IncomingMessage, publicOrigin: string | undefined, trustProxy: boolean) {
  const site = req.headers["sec-fetch-site"];
  if (typeof site === "string" && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.origin;
  if (typeof origin !== "string") return false;
  if (publicOrigin) return origin === publicOrigin;
  const forwarded = trustProxy ? req.headers["x-forwarded-proto"] : undefined;
  const protocol = typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "http";
  return origin === `${protocol}://${req.headers.host}`;
}

/** The client address. Behind a trusted proxy, the last X-Forwarded-For entry, which the proxy itself added. */
export function clientAddress(req: IncomingMessage, trustProxy: boolean) {
  const forwarded = req.headers["x-forwarded-for"];
  if (trustProxy && typeof forwarded === "string") {
    const last = forwarded.split(",").map(item => item.trim()).filter(Boolean).at(-1);
    if (last) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Serves the built app. Hashed files under /assets/ are immutable; the shell, manifest and service worker are
 * revalidated so updates reach the device. Unknown paths without an extension get the app shell.
 */
export async function serveStatic(context: Context, root: string) {
  const { url, res } = context;
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  const resolved = path.resolve(root, `.${pathname}`);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return false;
  let file = resolved;
  try {
    if (!(await stat(file)).isFile()) throw new Error("not a file");
  } catch {
    if (path.extname(pathname)) return false;
    file = path.join(root, "index.html");
  }
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    return false;
  }
  const relative = path.relative(root, file);
  const immutable = relative.startsWith(`assets${path.sep}`);
  res.writeHead(200, {
    "Content-Type": types[path.extname(file)] ?? "application/octet-stream",
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    ...(relative === "sw.js" ? { "Service-Worker-Allowed": "/" } : {}),
  });
  res.end(context.req.method === "HEAD" ? undefined : body);
  return true;
}
