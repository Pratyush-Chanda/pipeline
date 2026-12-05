export const isGitHubPagesBuild = import.meta.env.BASE_URL === "/pipeline/";

const API_ORIGIN_KEY = "pipeline-api-origin";

/**
 * Returns a normalized origin (no path, query, hash or credentials) for an
 * HTTPS server, or for plain HTTP on localhost during development. Anything
 * else is rejected so a bad stored value can never become the API base.
 */
export function normalizeApiOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const isLocalHttp =
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    if (url.protocol !== "https:" && !isLocalHttp) return null;
    if (url.username || url.password) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function getRuntimeApiOrigin(): string | undefined {
  const configured = normalizeApiOrigin(import.meta.env.VITE_API_ORIGIN || "");
  if (typeof window === "undefined") return configured || undefined;
  let stored: string | null = null;
  try {
    // localStorage can throw in some privacy modes or when storage is disabled.
    stored = normalizeApiOrigin(window.localStorage.getItem(API_ORIGIN_KEY) || "");
  } catch {
    stored = null;
  }
  return stored || configured || undefined;
}

export const staticPagesNeedsBackend = isGitHubPagesBuild && !getRuntimeApiOrigin();

export function getTrpcUrl(apiOrigin: string | undefined, isPagesBuild = false): string {
  const raw = apiOrigin || "";
  const normalized = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (normalized) return `${normalized}/api/trpc`;
  return isPagesBuild ? "/__pipeline_server_required__" : "/api/trpc";
}
