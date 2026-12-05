import { isIP } from "node:net";
import { TRPCError } from "@trpc/server";
import { COOKIE_NAME } from "../shared/const";
import { z } from "zod";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";

type Mirror = {
  name: string;
  uri: string;
  region?: string;
  flag?: string;
  uptime?: number;
  down?: boolean;
  api?: boolean;
  cors?: boolean;
  published?: boolean;
  lastStatus?: number | null;
  latencyMs?: number;
  healthy?: boolean;
  webHealthy?: boolean;
  webLatencyMs?: number;
};

type DirectoryMeta = {
  uri?: string;
  region?: string;
  flag?: string;
  type?: string;
  api?: boolean;
  cors?: boolean;
  published?: boolean;
  monitor?: {
    uptime?: number;
    down?: boolean;
    last_status?: number;
  } | null;
};

type DirectoryRow = [string, DirectoryMeta];

let directoryCache: { expires: number; mirrors: Mirror[] } | null = null;
let autoMirrorCache: { expires: number; mirror: Mirror; candidates: Mirror[] } | null = null;

const page = z.number().int().min(1).max(20).optional();
const MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
const MAX_API_RESPONSE_BYTES = 12 * 1024 * 1024;

/**
 * Mirrors are origins, not arbitrary URLs. Requiring an origin-only HTTPS
 * hostname keeps path tricks, credentials, IP literals, and local hosts out
 * of the server-side fetch path. The caller must also match a live directory
 * entry before the server will contact it.
 */
export function normalizeMirrorUri(value: string): string | null {
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !hostname.includes(".") ||
      hostname.length > 253 ||
      isIP(hostname) !== 0 ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      return null;
    }

    return `https://${hostname}`;
  } catch {
    return null;
  }
}

const selectedMirror = z
  .string()
  .url()
  .refine((value) => normalizeMirrorUri(value) !== null, "Mirror must be an origin-only public HTTPS URL");

export async function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;

  return fetch(input, { ...init, signal });
}

async function readJsonWithLimit<T>(response: Response, maxBytes: number): Promise<T> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Upstream JSON response exceeded the size limit.");
  }

  if (!response.body) {
    throw new Error("Upstream returned an empty JSON response.");
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Upstream JSON response exceeded the size limit.");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return JSON.parse(new TextDecoder().decode(body)) as T;
}

class UpstreamHttpError extends Error {
  constructor(readonly status: number) {
    super(`Invidious returned HTTP ${status}`);
    this.name = "UpstreamHttpError";
  }
}

export function parseMirrorRow(row: unknown): Mirror | null {
  if (!Array.isArray(row) || row.length < 2) return null;

  const [rawName, rawMeta] = row as [unknown, unknown];
  if (
    typeof rawName !== "string" ||
    !rawName.trim() ||
    !rawMeta ||
    typeof rawMeta !== "object" ||
    Array.isArray(rawMeta)
  ) {
    return null;
  }

  const meta = rawMeta as DirectoryMeta;
  const uri = typeof meta.uri === "string" ? normalizeMirrorUri(meta.uri) : null;
  if (!uri || meta.type !== "https") return null;

  const monitor = meta.monitor;
  const uptime =
    typeof monitor?.uptime === "number" && Number.isFinite(monitor.uptime)
      ? monitor.uptime
      : undefined;

  return {
    name: rawName.trim().slice(0, 100),
    uri,
    region: typeof meta.region === "string" ? meta.region : undefined,
    flag: typeof meta.flag === "string" ? meta.flag : undefined,
    uptime,
    down: typeof monitor?.down === "boolean" ? monitor.down : undefined,
    api: typeof meta.api === "boolean" ? meta.api : undefined,
    cors: typeof meta.cors === "boolean" ? meta.cors : undefined,
    published: typeof meta.published === "boolean" ? meta.published : undefined,
    lastStatus:
      typeof monitor?.last_status === "number" && Number.isFinite(monitor.last_status)
        ? monitor.last_status
        : null,
  };
}

export function rankMirrors(mirrors: Mirror[]): Mirror[] {
  return mirrors
    .filter(
      (item) =>
        item.published !== false &&
        item.down !== true &&
        item.api !== false &&
        (item.uptime ?? 0) >= 90,
    )
    .sort((a, b) => (b.uptime ?? 0) - (a.uptime ?? 0));
}

async function fetchDirectory(): Promise<Mirror[]> {
  if (directoryCache && directoryCache.expires > Date.now()) {
    return directoryCache.mirrors;
  }

  const response = await fetchWithTimeout(
    "https://api.invidious.io/instances.json?sort_by=type,users",
    {
      headers: { accept: "application/json" },
      redirect: "error",
    },
    8000,
  );

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Mirror directory unavailable.");
  }

  const rows = await readJsonWithLimit<unknown>(response, MAX_DIRECTORY_BYTES);
  if (!Array.isArray(rows)) {
    throw new Error("Mirror directory returned an invalid response.");
  }

  const mirrors = rows
    .map(parseMirrorRow)
    .filter((item): item is Mirror => Boolean(item))
    .filter((item) => item.published !== false && item.down !== true)
    .slice(0, 30);

  directoryCache = { expires: Date.now() + 5 * 60_000, mirrors };
  return mirrors;
}

async function checkMirror(mirror: Mirror): Promise<Mirror> {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${mirror.uri}/api/v1/stats`,
      {
        headers: { accept: "application/json" },
        redirect: "error",
      },
      5000,
    );
    const checked = {
      ...mirror,
      latencyMs: Date.now() - started,
      lastStatus: response.status,
      healthy: response.ok,
    };
    await response.body?.cancel().catch(() => undefined);
    return checked;
  } catch {
    return {
      ...mirror,
      latencyMs: Date.now() - started,
      healthy: false,
    };
  }
}

async function checkWebMirror(mirror: Mirror): Promise<Mirror> {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${mirror.uri}/`,
      {
        headers: { accept: "text/html", "user-agent": "pipeline/1.0" },
        redirect: "error",
      },
      5000,
    );
    const checked = {
      ...mirror,
      webLatencyMs: Date.now() - started,
      webHealthy: response.ok,
    };
    await response.body?.cancel().catch(() => undefined);
    return checked;
  } catch {
    return {
      ...mirror,
      webLatencyMs: Date.now() - started,
      webHealthy: false,
    };
  }
}

async function chooseMirror(
  manual?: string,
): Promise<{ mirror: Mirror; candidates: Mirror[] }> {
  if (!manual && autoMirrorCache && autoMirrorCache.expires > Date.now()) {
    return {
      mirror: autoMirrorCache.mirror,
      candidates: autoMirrorCache.candidates,
    };
  }

  const discovered = await fetchDirectory();
  const manualUri = manual ? normalizeMirrorUri(manual) : null;

  // A caller-supplied origin is contacted only when it exactly matches a
  // currently listed directory entry. Stale/unlisted preferences fall back
  // to automatic selection without making a request to the supplied host.
  if (manualUri) {
    const listed = discovered.find((item) => item.uri === manualUri);
    if (listed) {
      const checked = await checkMirror(listed);
      if (checked.healthy) {
        return {
          mirror: checked,
          candidates: [checked, ...discovered.filter((item) => item.uri !== checked.uri)],
        };
      }
    }
  }

  const candidates = rankMirrors(discovered).slice(0, 8);
  const checked = await Promise.all(candidates.map(checkMirror));
  const healthy = checked
    .filter((item) => item.healthy)
    .sort(
      (a, b) =>
        (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999) ||
        (b.uptime ?? 0) - (a.uptime ?? 0),
    );

  if (!healthy[0]) {
    throw new Error("No healthy Invidious mirrors are available right now.");
  }

  autoMirrorCache = {
    expires: Date.now() + 2 * 60_000,
    mirror: healthy[0],
    candidates: checked,
  };

  return {
    mirror: healthy[0],
    candidates: checked.sort(
      (a, b) =>
        Number(Boolean(b.healthy)) - Number(Boolean(a.healthy)) ||
        (b.uptime ?? 0) - (a.uptime ?? 0),
    ),
  };
}

export function resetMirrorCaches() {
  directoryCache = null;
  autoMirrorCache = null;
}

export async function requestWithFallback<T>(
  mirrors: Mirror[],
  request: (mirror: Mirror) => Promise<T>,
): Promise<T> {
  const errors: unknown[] = [];

  for (const mirror of mirrors) {
    try {
      return await request(mirror);
    } catch (error) {
      errors.push(error);
    }
  }

  throw new AggregateError(
    errors,
    "No healthy Invidious mirror could serve this request. Try again shortly.",
  );
}

export function normalizeMediaUrls<T>(value: T, mirrorUri: string): T {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeMediaUrls(item, mirrorUri)) as T;
  }
  if (!value || typeof value !== "object") return value;

  const result = { ...(value as Record<string, unknown>) };
  for (const [key, item] of Object.entries(result)) {
    if (
      typeof item === "string" &&
      ["url", "hlsUrl", "dashUrl", "thumbnail", "playlistThumbnail"].includes(key) &&
      item.startsWith("/")
    ) {
      result[key] = new URL(item, mirrorUri).toString();
    } else if (item && typeof item === "object") {
      result[key] = normalizeMediaUrls(item, mirrorUri);
    }
  }

  return result as T;
}

async function invidious<T>(
  path: string,
  params?: Record<string, string | number | undefined>,
  manual?: string,
): Promise<T> {
  const requestFrom = async (selection: { mirror: Mirror; candidates: Mirror[] }) => {
    const attempts = [
      selection.mirror,
      ...selection.candidates.filter((item) => item.uri !== selection.mirror.uri),
    ].slice(0, 8);

    return requestWithFallback(attempts, async (mirror) => {
      const url = new URL(`${mirror.uri}/api/v1${path}`);
      Object.entries(params ?? {}).forEach(([key, value]) => {
        if (value !== undefined) url.searchParams.set(key, String(value));
      });

      const response = await fetchWithTimeout(
        url,
        {
          headers: { accept: "application/json" },
          redirect: "error",
        },
        12_000,
      );

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new UpstreamHttpError(response.status);
      }

      const json = await readJsonWithLimit<T>(response, MAX_API_RESPONSE_BYTES);
      if (!manual) {
        autoMirrorCache = {
          expires: Date.now() + 2 * 60_000,
          mirror,
          candidates: selection.candidates,
        };
      }

      return normalizeMediaUrls(json, mirror.uri);
    });
  };

  try {
    return await requestFrom(await chooseMirror(manual));
  } catch (error) {
    if (manual) throw error;
    resetMirrorCaches();
    return requestFrom(await chooseMirror());
  }
}

function isUnsupportedTypedSearch(error: unknown): boolean {
  return (
    error instanceof AggregateError &&
    error.errors.length > 0 &&
    error.errors.every(
      (item) =>
        item instanceof UpstreamHttpError &&
        (item.status === 400 || item.status === 422),
    )
  );
}

export function normalizeSearchResults(items: unknown[]): unknown[] {
  return items
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const value = { ...(item as Record<string, unknown>) };
      if (!value.type) {
        value.type = value.playlistId
          ? "playlist"
          : value.authorId && !value.videoId
            ? "channel"
            : "video";
      }
      if (value.type === "channel" && !value.title && value.author) {
        value.title = value.author;
      }
      if (value.type === "playlist" && !value.title && value.playlistTitle) {
        value.title = value.playlistTitle;
      }
      return value;
    });
}

export async function searchInvidious(
  query: string,
  currentPage?: number,
  type?: "video" | "channel" | "playlist" | "all",
  manual?: string,
) {
  try {
    return normalizeSearchResults(
      await invidious<unknown[]>("/search", { q: query, page: currentPage, type }, manual),
    );
  } catch (error) {
    if (type === "video" && isUnsupportedTypedSearch(error)) {
      return normalizeSearchResults(
        await invidious<unknown[]>("/search", { q: query, page: currentPage }, manual),
      );
    }
    throw error;
  }
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  invidious: router({
    config: publicProcedure.query(() => ({ configured: true, requiresApiKey: false })),
    mirrors: publicProcedure.query(async () => {
      const mirrors = await fetchDirectory();
      return Promise.all(mirrors.slice(0, 20).map(checkWebMirror));
    }),
    selectMirror: publicProcedure.input(z.object({ uri: selectedMirror })).query(async ({ input }) => {
      const uri = normalizeMirrorUri(input.uri);
      const listed = uri
        ? (await fetchDirectory()).find((item) => item.uri === uri)
        : undefined;

      if (!listed) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Choose a mirror listed in the public Invidious directory.",
        });
      }

      return checkMirror(listed);
    }),
    popular: publicProcedure
      .input(z.object({ region: z.string().length(2).optional(), mirror: selectedMirror.optional() }).optional())
      .query(({ input }) =>
        invidious<unknown[]>("/popular", { region: input?.region ?? "US" }, input?.mirror),
      ),
    trending: publicProcedure
      .input(
        z
          .object({
            region: z.string().length(2).optional(),
            type: z.enum(["default", "music", "gaming", "movies"]).optional(),
            mirror: selectedMirror.optional(),
          })
          .optional(),
      )
      .query(({ input }) =>
        invidious<unknown[]>(
          "/trending",
          { region: input?.region ?? "US", type: input?.type },
          input?.mirror,
        ),
      ),
    search: publicProcedure
      .input(
        z.object({
          query: z.string().trim().min(1).max(120),
          page,
          type: z.enum(["video", "channel", "playlist", "all"]).default("video"),
          mirror: selectedMirror.optional(),
        }),
      )
      .query(({ input }) =>
        searchInvidious(input.query, input.page, input.type, input.mirror),
      ),
    video: publicProcedure
      .input(z.object({ id: z.string().trim().min(1).max(64), mirror: selectedMirror.optional() }))
      .query(async ({ input }) => {
        try {
          return await invidious<unknown>(
            `/videos/${encodeURIComponent(input.id)}`,
            undefined,
            input.mirror,
          );
        } catch {
          return {
            videoId: input.id,
            unavailable: true,
            error: "Video metadata is currently unavailable. Try again or choose another mirror.",
          };
        }
      }),
    channel: publicProcedure
      .input(
        z.object({
          id: z.string().trim().min(1).max(128),
          page,
          mirror: selectedMirror.optional(),
        }),
      )
      .query(({ input }) =>
        invidious<unknown>(`/channels/${encodeURIComponent(input.id)}`, { page: input.page }, input.mirror),
      ),
    playlist: publicProcedure
      .input(
        z.object({
          id: z.string().trim().min(1).max(128),
          page,
          mirror: selectedMirror.optional(),
        }),
      )
      .query(({ input }) =>
        invidious<unknown>(`/playlists/${encodeURIComponent(input.id)}`, { page: input.page }, input.mirror),
      ),
  }),
});

export type AppRouter = typeof appRouter;
