import type { RequestHandler } from "express";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://pratyush-chanda.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

export function getAllowedCorsOrigins(
  configured = process.env.CORS_ALLOWED_ORIGINS ?? "",
): string[] {
  return Array.from(new Set([
      ...DEFAULT_ALLOWED_ORIGINS,
      ...configured
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => {
          try {
            const parsed = new URL(origin);
            return (
              parsed.protocol === "https:" &&
              parsed.origin === origin &&
              !parsed.username &&
              !parsed.password
            );
          } catch {
            return false;
          }
        }),
    ]));

}

/**
 * Narrow CORS support for the public Pages frontend and explicitly configured
 * deployments. This is not an authorization boundary: API procedures remain
 * public, and the allowlist only controls browser access from other origins.
 */
export function createCorsMiddleware(
  origins = getAllowedCorsOrigins(),
): RequestHandler {
  const allowed = new Set(origins);

  return (req, res, next) => {
    const origin = req.get("origin");

    if (origin && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.vary("Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, trpc-accept, x-trpc-source",
      );
      res.setHeader("Access-Control-Max-Age", "600");

      if (req.method === "OPTIONS") {
        res.sendStatus(204);
        return;
      }
    } else if (origin && req.method === "OPTIONS") {
      res.sendStatus(403);
      return;
    }

    next();
  };
}
