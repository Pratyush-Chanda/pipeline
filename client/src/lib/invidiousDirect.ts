import { normalizeMediaUrls, normalizeSearchResults } from "../../../server/invidiousShared";

/**
 * Browser-side Invidious client.
 *
 * Public Invidious instances routinely refuse requests that come from cloud
 * datacenter IPs (HTTP 401/403 or a bot-protection page), which makes the
 * server-side proxy fail with "No healthy Invidious mirror". Requests made from
 * the visitor's own browser come from a normal IP, so the app falls back to
 * calling CORS-enabled mirrors directly. Responses are normalized with the same
 * helpers the server uses, so callers get identical data either way.
 */

export type DirectMirror = { uri: string; uptime: number };

const DIRECTORY_URL = "https://api.invidious.io/instances.json?sort_by=type,users";
const DIRECTORY_TTL_MS = 10 * 60_000;
const DIRECTORY_TIMEOUT_MS = 6_000;
const REQUEST_TIMEOUT_MS = 9_000;
const STAGGER_MS = 700;
const MAX_ATTEMPTS = 6;

let directoryCache: { expires: number; mirrors: DirectMirror[] } | null = null;
let lastGoodMirror: string | null = null;

export function resetDirectCaches() {
  directoryCache = null;
  lastGoodMirror = null;
}

function originOnlyHttps(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.replace(/\.$/, "").toLowerCase();
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !host.includes(".") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(":") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".localhost")
    ) {
      return null;
    }
    return `https://${host}`;
  } catch {
    return null;
  }
}

/** Keep only mirrors a browser can actually call: HTTPS, API on, CORS on, not down. */
export function selectDirectMirrors(rows: unknown): DirectMirror[] {
  if (!Array.isArray(rows)) return [];
  const mirrors: DirectMirror[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const meta = row[1] as Record<string, any> | null;
    if (!meta || typeof meta !== "object") continue;
    const uri = originOnlyHttps(meta.uri);
    if (!uri || meta.type !== "https" || meta.api === false || meta.cors !== true) continue;
    if (meta.published === false || meta.monitor?.down === true) continue;
    const uptime = typeof meta.monitor?.uptime === "number" ? meta.monitor.uptime : 0;
    if (uptime < 85) continue;
    mirrors.push({ uri, uptime });
  }
  return mirrors.sort((a, b) => b.uptime - a.uptime);
}

async function fetchJson(url: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {
    credentials: "omit",
    // No custom headers: keeps these cross-origin GETs "simple" (no preflight).
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new DirectHttpError(response.status);
  // Bot-protection pages answer 200 with HTML; json() then throws and we move on.
  return response.json();
}

export class DirectHttpError extends Error {
  constructor(public status: number) {
    super(`Mirror responded with HTTP ${status}`);
    this.name = "DirectHttpError";
  }
}

/** Own-server directory as a backup in case api.invidious.io is unreachable from the browser. */
async function loadOwnServerDirectory(trpcUrl: string | undefined): Promise<DirectMirror[]> {
  if (!trpcUrl || trpcUrl.includes("__pipeline_server_required__")) return [];
  const input = encodeURIComponent(JSON.stringify({ json: null }));
  const body = (await fetchJson(
    `${trpcUrl}/invidious.mirrors?input=${input}`,
    DIRECTORY_TIMEOUT_MS,
  )) as { result?: { data?: { json?: Array<{ uri?: string; cors?: boolean; uptime?: number; down?: boolean }> } } };
  const rows = body?.result?.data?.json ?? [];
  return rows
    .filter((m) => m.cors === true && m.down !== true)
    .map((m) => ({ uri: originOnlyHttps(m.uri) ?? "", uptime: m.uptime ?? 0 }))
    .filter((m) => m.uri);
}

export async function loadDirectMirrors(trpcUrl?: string): Promise<DirectMirror[]> {
  if (directoryCache && directoryCache.expires > Date.now()) return directoryCache.mirrors;
  let mirrors: DirectMirror[] = [];
  try {
    mirrors = selectDirectMirrors(await fetchJson(DIRECTORY_URL, DIRECTORY_TIMEOUT_MS));
  } catch {
    // fall through to the backup directory below
  }
  if (!mirrors.length) {
    try {
      mirrors = await loadOwnServerDirectory(trpcUrl);
    } catch {
      mirrors = [];
    }
  }
  if (mirrors.length) directoryCache = { expires: Date.now() + DIRECTORY_TTL_MS, mirrors };
  return mirrors;
}

type Params = Record<string, string | number | undefined>;

/**
 * Tries mirrors with staggered starts and resolves with the first valid JSON
 * answer, aborting the rest. Rejects with an AggregateError when none work.
 */
async function raceMirrors<T>(
  mirrors: string[],
  path: string,
  params: Params | undefined,
): Promise<T> {
  const controller = new AbortController();
  const errors: unknown[] = [];

  const attempt = async (uri: string, index: number): Promise<{ uri: string; json: T }> => {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, index * STAGGER_MS));
    }
    if (controller.signal.aborted) throw new Error("aborted");
    const url = new URL(`${uri}/api/v1${path}`);
    Object.entries(params ?? {}).forEach(([key, value]) => {
      if (value !== undefined) url.searchParams.set(key, String(value));
    });
    const json = (await fetchJson(url.toString(), REQUEST_TIMEOUT_MS, controller.signal)) as T;
    if (json === null || typeof json !== "object") throw new Error("Unexpected response shape");
    return { uri, json };
  };

  try {
    const winner = await Promise.any(
      mirrors.map((uri, index) =>
        attempt(uri, index).catch((error) => {
          errors.push(error);
          throw error;
        }),
      ),
    );
    lastGoodMirror = winner.uri;
    return normalizeMediaUrls(winner.json, winner.uri);
  } catch {
    throw new AggregateError(errors, "No Invidious mirror could be reached from this browser.");
  } finally {
    controller.abort();
  }
}

export async function directRequest<T>(
  path: string,
  params?: Params,
  options: { manualMirror?: string; trpcUrl?: string } = {},
): Promise<T> {
  const manual = originOnlyHttps(options.manualMirror);
  let candidates: string[];
  if (manual) {
    candidates = [manual];
  } else {
    const directory = (await loadDirectMirrors(options.trpcUrl)).map((m) => m.uri);
    candidates = lastGoodMirror
      ? [lastGoodMirror, ...directory.filter((uri) => uri !== lastGoodMirror)]
      : directory;
    candidates = candidates.slice(0, MAX_ATTEMPTS);
  }
  if (!candidates.length) throw new Error("No browser-reachable Invidious mirror is listed right now.");
  return raceMirrors<T>(candidates, path, params);
}

const enc = encodeURIComponent;

/** Same procedures, same output shapes as server/routers.ts `invidious.*`. */
export const directProcedures: Record<
  string,
  (input: any, trpcUrl?: string) => Promise<unknown>
> = {
  "invidious.popular": (input) =>
    directRequest("/popular", { region: input?.region ?? "US" }, { manualMirror: input?.mirror }),
  "invidious.trending": (input) =>
    directRequest(
      "/trending",
      { region: input?.region ?? "US", type: input?.type },
      { manualMirror: input?.mirror },
    ),
  "invidious.search": async (input) => {
    const type = input?.type ?? "video";
    const run = (withType: boolean) =>
      directRequest<unknown[]>(
        "/search",
        { q: input.query, page: input.page, type: withType ? type : undefined },
        { manualMirror: input?.mirror },
      );
    try {
      return normalizeSearchResults(await run(true));
    } catch (error) {
      // Mirrors without typed search answer 400/422; only then retry untyped.
      const unsupported =
        error instanceof AggregateError &&
        error.errors.length > 0 &&
        error.errors.every(
          (item) => item instanceof DirectHttpError && (item.status === 400 || item.status === 422),
        );
      if (type === "video" && unsupported) return normalizeSearchResults(await run(false));
      throw error;
    }
  },
  "invidious.video": async (input) => {
    try {
      return await directRequest(`/videos/${enc(input.id)}`, undefined, { manualMirror: input?.mirror });
    } catch {
      return {
        videoId: input.id,
        unavailable: true,
        error: "Video metadata is currently unavailable. Try again or choose another mirror.",
      };
    }
  },
  "invidious.channel": (input) =>
    directRequest(`/channels/${enc(input.id)}`, { page: input.page }, { manualMirror: input?.mirror }),
  "invidious.playlist": (input) =>
    directRequest(`/playlists/${enc(input.id)}`, { page: input.page }, { manualMirror: input?.mirror }),
};
