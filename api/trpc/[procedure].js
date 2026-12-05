// server/vercel-handler.ts
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";

// server/routers.ts
import { isIP } from "node:net";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

// server/invidiousShared.ts
function normalizeMediaUrls(value, mirrorUri) {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeMediaUrls(item, mirrorUri));
  }
  if (!value || typeof value !== "object") return value;
  const result = { ...value };
  for (const [key, item] of Object.entries(result)) {
    if (typeof item === "string" && ["url", "hlsUrl", "dashUrl", "thumbnail", "playlistThumbnail"].includes(key) && item.startsWith("/")) {
      result[key] = new URL(item, mirrorUri).toString();
    } else if (item && typeof item === "object") {
      result[key] = normalizeMediaUrls(item, mirrorUri);
    }
  }
  return result;
}
function normalizeSearchResults(items) {
  return items.filter((item) => item && typeof item === "object").map((item) => {
    const value = { ...item };
    if (!value.type) {
      value.type = value.playlistId ? "playlist" : value.authorId && !value.videoId ? "channel" : "video";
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

// server/_core/trpc.ts
import { initTRPC } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;

// server/routers.ts
var directoryCache = null;
var autoMirrorCache = null;
var page = z.number().int().min(1).max(20).optional();
var MAX_DIRECTORY_BYTES = 2 * 1024 * 1024;
var MAX_API_RESPONSE_BYTES = 12 * 1024 * 1024;
function normalizeMirrorUri(value) {
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash || !hostname.includes(".") || hostname.length > 253 || isIP(hostname) !== 0 || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
      return null;
    }
    return `https://${hostname}`;
  } catch {
    return null;
  }
}
var selectedMirror = z.string().url().refine((value) => normalizeMirrorUri(value) !== null, "Mirror must be an origin-only public HTTPS URL");
async function fetchWithTimeout(input, init = {}, timeoutMs = 1e4) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  return fetch(input, { ...init, signal });
}
async function readJsonWithLimit(response, maxBytes) {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => void 0);
    throw new Error("Upstream JSON response exceeded the size limit.");
  }
  if (!response.body) {
    throw new Error("Upstream returned an empty JSON response.");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => void 0);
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
  return JSON.parse(new TextDecoder().decode(body));
}
var UpstreamHttpError = class extends Error {
  constructor(status) {
    super(`Invidious returned HTTP ${status}`);
    this.status = status;
    this.name = "UpstreamHttpError";
  }
};
function parseMirrorRow(row) {
  if (!Array.isArray(row) || row.length < 2) return null;
  const [rawName, rawMeta] = row;
  if (typeof rawName !== "string" || !rawName.trim() || !rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta)) {
    return null;
  }
  const meta = rawMeta;
  const uri = typeof meta.uri === "string" ? normalizeMirrorUri(meta.uri) : null;
  if (!uri || meta.type !== "https") return null;
  const monitor = meta.monitor;
  const uptime = typeof monitor?.uptime === "number" && Number.isFinite(monitor.uptime) ? monitor.uptime : void 0;
  return {
    name: rawName.trim().slice(0, 100),
    uri,
    region: typeof meta.region === "string" ? meta.region : void 0,
    flag: typeof meta.flag === "string" ? meta.flag : void 0,
    uptime,
    down: typeof monitor?.down === "boolean" ? monitor.down : void 0,
    api: typeof meta.api === "boolean" ? meta.api : void 0,
    cors: typeof meta.cors === "boolean" ? meta.cors : void 0,
    published: typeof meta.published === "boolean" ? meta.published : void 0,
    lastStatus: typeof monitor?.last_status === "number" && Number.isFinite(monitor.last_status) ? monitor.last_status : null
  };
}
function rankMirrors(mirrors) {
  return mirrors.filter(
    (item) => item.published !== false && item.down !== true && item.api !== false && (item.uptime ?? 0) >= 90
  ).sort((a, b) => (b.uptime ?? 0) - (a.uptime ?? 0));
}
async function fetchDirectory() {
  if (directoryCache && directoryCache.expires > Date.now()) {
    return directoryCache.mirrors;
  }
  const response = await fetchWithTimeout(
    "https://api.invidious.io/instances.json?sort_by=type,users",
    {
      headers: { accept: "application/json" },
      redirect: "error"
    },
    8e3
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => void 0);
    throw new Error("Mirror directory unavailable.");
  }
  const rows = await readJsonWithLimit(response, MAX_DIRECTORY_BYTES);
  if (!Array.isArray(rows)) {
    throw new Error("Mirror directory returned an invalid response.");
  }
  const mirrors = rows.map(parseMirrorRow).filter((item) => Boolean(item)).filter((item) => item.published !== false && item.down !== true).slice(0, 30);
  directoryCache = { expires: Date.now() + 5 * 6e4, mirrors };
  return mirrors;
}
async function checkMirror(mirror) {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${mirror.uri}/api/v1/stats`,
      {
        headers: { accept: "application/json" },
        redirect: "error"
      },
      5e3
    );
    const checked = {
      ...mirror,
      latencyMs: Date.now() - started,
      lastStatus: response.status,
      healthy: response.ok
    };
    await response.body?.cancel().catch(() => void 0);
    return checked;
  } catch {
    return {
      ...mirror,
      latencyMs: Date.now() - started,
      healthy: false
    };
  }
}
function allowsFraming(headers) {
  if (headers.get("x-frame-options")) return false;
  const csp = headers.get("content-security-policy");
  if (!csp) return true;
  for (const directive of csp.split(",").flatMap((part) => part.split(";"))) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name?.toLowerCase() !== "frame-ancestors") continue;
    return sources.some((source) => ["*", "https:", "https://*"].includes(source.toLowerCase()));
  }
  return true;
}
async function checkWebMirror(mirror) {
  const started = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${mirror.uri}/`,
      {
        headers: { accept: "text/html", "user-agent": "pipeline/1.0" },
        redirect: "error"
      },
      5e3
    );
    const checked = {
      ...mirror,
      webLatencyMs: Date.now() - started,
      webHealthy: response.ok,
      webFrameable: response.ok ? allowsFraming(response.headers) : void 0
    };
    await response.body?.cancel().catch(() => void 0);
    return checked;
  } catch {
    return {
      ...mirror,
      webLatencyMs: Date.now() - started,
      webHealthy: false
    };
  }
}
async function chooseMirror(manual) {
  if (!manual && autoMirrorCache && autoMirrorCache.expires > Date.now()) {
    return {
      mirror: autoMirrorCache.mirror,
      candidates: autoMirrorCache.candidates
    };
  }
  const discovered = await fetchDirectory();
  const manualUri = manual ? normalizeMirrorUri(manual) : null;
  if (manualUri) {
    const listed = discovered.find((item) => item.uri === manualUri);
    if (listed) {
      const checked2 = await checkMirror(listed);
      if (checked2.healthy) {
        return {
          mirror: checked2,
          candidates: [checked2, ...discovered.filter((item) => item.uri !== checked2.uri)]
        };
      }
    }
  }
  const candidates = rankMirrors(discovered).slice(0, 8);
  const checked = await Promise.all(candidates.map(checkMirror));
  const healthy = checked.filter((item) => item.healthy).sort(
    (a, b) => (a.latencyMs ?? 9999) - (b.latencyMs ?? 9999) || (b.uptime ?? 0) - (a.uptime ?? 0)
  );
  if (!healthy[0]) {
    throw new Error("No healthy Invidious mirrors are available right now.");
  }
  autoMirrorCache = {
    expires: Date.now() + 2 * 6e4,
    mirror: healthy[0],
    candidates: checked
  };
  return {
    mirror: healthy[0],
    candidates: checked.sort(
      (a, b) => Number(Boolean(b.healthy)) - Number(Boolean(a.healthy)) || (b.uptime ?? 0) - (a.uptime ?? 0)
    )
  };
}
function resetMirrorCaches() {
  directoryCache = null;
  autoMirrorCache = null;
}
async function requestWithFallback(mirrors, request) {
  const errors = [];
  for (const mirror of mirrors) {
    try {
      return await request(mirror);
    } catch (error) {
      errors.push(error);
    }
  }
  throw new AggregateError(
    errors,
    "No healthy Invidious mirror could serve this request. Try again shortly."
  );
}
async function invidious(path, params, manual) {
  const requestFrom = async (selection) => {
    const attempts = [
      selection.mirror,
      ...selection.candidates.filter((item) => item.uri !== selection.mirror.uri)
    ].slice(0, 8);
    return requestWithFallback(attempts, async (mirror) => {
      const url = new URL(`${mirror.uri}/api/v1${path}`);
      Object.entries(params ?? {}).forEach(([key, value]) => {
        if (value !== void 0) url.searchParams.set(key, String(value));
      });
      const response = await fetchWithTimeout(
        url,
        {
          headers: { accept: "application/json" },
          redirect: "error"
        },
        12e3
      );
      if (!response.ok) {
        await response.body?.cancel().catch(() => void 0);
        throw new UpstreamHttpError(response.status);
      }
      const json = await readJsonWithLimit(response, MAX_API_RESPONSE_BYTES);
      if (!manual) {
        autoMirrorCache = {
          expires: Date.now() + 2 * 6e4,
          mirror,
          candidates: selection.candidates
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
function isUnsupportedTypedSearch(error) {
  return error instanceof AggregateError && error.errors.length > 0 && error.errors.every(
    (item) => item instanceof UpstreamHttpError && (item.status === 400 || item.status === 422)
  );
}
async function searchInvidious(query, currentPage, type, manual) {
  try {
    return normalizeSearchResults(
      await invidious("/search", { q: query, page: currentPage, type }, manual)
    );
  } catch (error) {
    if (type === "video" && isUnsupportedTypedSearch(error)) {
      return normalizeSearchResults(
        await invidious("/search", { q: query, page: currentPage }, manual)
      );
    }
    throw error;
  }
}
var appRouter = router({
  invidious: router({
    config: publicProcedure.query(() => ({ configured: true, requiresApiKey: false })),
    mirrors: publicProcedure.query(async () => {
      const mirrors = await fetchDirectory();
      return Promise.all(mirrors.slice(0, 20).map(checkWebMirror));
    }),
    selectMirror: publicProcedure.input(z.object({ uri: selectedMirror })).query(async ({ input }) => {
      const uri = normalizeMirrorUri(input.uri);
      const listed = uri ? (await fetchDirectory()).find((item) => item.uri === uri) : void 0;
      if (!listed) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Choose a mirror listed in the public Invidious directory."
        });
      }
      return checkMirror(listed);
    }),
    popular: publicProcedure.input(z.object({ region: z.string().length(2).optional(), mirror: selectedMirror.optional() }).optional()).query(
      ({ input }) => invidious("/popular", { region: input?.region ?? "US" }, input?.mirror)
    ),
    trending: publicProcedure.input(
      z.object({
        region: z.string().length(2).optional(),
        type: z.enum(["default", "music", "gaming", "movies"]).optional(),
        mirror: selectedMirror.optional()
      }).optional()
    ).query(
      ({ input }) => invidious(
        "/trending",
        { region: input?.region ?? "US", type: input?.type },
        input?.mirror
      )
    ),
    search: publicProcedure.input(
      z.object({
        query: z.string().trim().min(1).max(120),
        page,
        type: z.enum(["video", "channel", "playlist", "all"]).default("video"),
        mirror: selectedMirror.optional()
      })
    ).query(
      ({ input }) => searchInvidious(input.query, input.page, input.type, input.mirror)
    ),
    video: publicProcedure.input(z.object({ id: z.string().trim().min(1).max(64), mirror: selectedMirror.optional() })).query(async ({ input }) => {
      try {
        return await invidious(
          `/videos/${encodeURIComponent(input.id)}`,
          void 0,
          input.mirror
        );
      } catch {
        return {
          videoId: input.id,
          unavailable: true,
          error: "Video metadata is currently unavailable. Try again or choose another mirror."
        };
      }
    }),
    channel: publicProcedure.input(
      z.object({
        id: z.string().trim().min(1).max(128),
        page,
        mirror: selectedMirror.optional()
      })
    ).query(
      ({ input }) => invidious(`/channels/${encodeURIComponent(input.id)}`, { page: input.page }, input.mirror)
    ),
    playlist: publicProcedure.input(
      z.object({
        id: z.string().trim().min(1).max(128),
        page,
        mirror: selectedMirror.optional()
      })
    ).query(
      ({ input }) => invidious(`/playlists/${encodeURIComponent(input.id)}`, { page: input.page }, input.mirror)
    )
  })
});

// server/_core/context.ts
async function createContext(opts) {
  return { req: opts.req, res: opts.res };
}

// server/_core/cors.ts
var DEFAULT_ALLOWED_ORIGINS = [
  "https://pratyush-chanda.github.io",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
];
function getAllowedCorsOrigins(configured = process.env.CORS_ALLOWED_ORIGINS ?? "") {
  return Array.from(/* @__PURE__ */ new Set([
    ...DEFAULT_ALLOWED_ORIGINS,
    ...configured.split(",").map((origin) => origin.trim()).filter((origin) => {
      try {
        const parsed = new URL(origin);
        return parsed.protocol === "https:" && parsed.origin === origin && !parsed.username && !parsed.password;
      } catch {
        return false;
      }
    })
  ]));
}
function createCorsMiddleware(origins = getAllowedCorsOrigins()) {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.get("origin");
    if (origin && allowed.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.vary("Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, trpc-accept, x-trpc-source"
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

// server/vercel-handler.ts
var app = express();
app.disable("x-powered-by");
app.use(createCorsMiddleware());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ limit: "2mb", extended: true }));
app.use(
  "/api/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext,
    onError({ error, path }) {
      console.error(`[tRPC] ${path ?? "unknown procedure"} failed:`, error);
    }
  })
);
var vercel_handler_default = app;
export {
  vercel_handler_default as default
};
