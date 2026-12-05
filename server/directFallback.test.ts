import { createTRPCClient } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directFallbackLink } from "../client/src/lib/directFallbackLink";
import {
  directRequest,
  resetDirectCaches,
  selectDirectMirrors,
} from "../client/src/lib/invidiousDirect";
import type { AppRouter } from "./routers";

const row = (host: string, over: Record<string, unknown> = {}) => [
  host,
  { type: "https", uri: `https://${host}`, api: true, cors: true, monitor: { uptime: 99, down: false }, ...over },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const anubisHtml = () =>
  new Response("<html><title>Making sure you're not a bot!</title></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });

describe("selectDirectMirrors", () => {
  it("keeps only browser-callable HTTPS mirrors, best uptime first", () => {
    const mirrors = selectDirectMirrors([
      row("a.example", { monitor: { uptime: 91 } }),
      row("b.example"),
      row("nocors.example", { cors: false }),
      row("noapi.example", { api: false }),
      row("down.example", { monitor: { uptime: 99, down: true } }),
      row("low.example", { monitor: { uptime: 40 } }),
      ["ip", { type: "https", uri: "https://1.2.3.4", api: true, cors: true, monitor: { uptime: 99 } }],
      ["http", { type: "http", uri: "http://plain.example", api: true, cors: true, monitor: { uptime: 99 } }],
      ["tor", { type: "onion", uri: "http://x.onion", api: true, cors: true }],
      "garbage",
    ]);
    expect(mirrors.map((m) => m.uri)).toEqual(["https://b.example", "https://a.example"]);
  });

  it("returns an empty list for non-array input", () => {
    expect(selectDirectMirrors(null)).toEqual([]);
    expect(selectDirectMirrors({})).toEqual([]);
  });
});

describe("directRequest", () => {
  beforeEach(() => resetDirectCaches());
  afterEach(() => vi.unstubAllGlobals());

  const directory = [row("blocked.example"), row("open.example", { monitor: { uptime: 95 } })];

  it("skips bot-protection pages and uses the first mirror that returns JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.startsWith("https://api.invidious.io")) return json(directory);
        if (url.startsWith("https://blocked.example")) return anubisHtml();
        return json([{ title: "ok", thumbnail: "/vi/x.jpg" }]);
      }),
    );
    const result = await directRequest<Array<{ thumbnail: string }>>("/popular", { region: "US" });
    expect(result[0].thumbnail).toBe("https://open.example/vi/x.jpg");
  });

  it("rejects with an AggregateError when no mirror can serve the request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        String(input).startsWith("https://api.invidious.io") ? json(directory) : json({}, 403),
      ),
    );
    await expect(directRequest("/popular")).rejects.toBeInstanceOf(AggregateError);
  });

  it("falls back to the app server's directory when api.invidious.io is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.startsWith("https://api.invidious.io")) throw new TypeError("blocked by CORS");
        if (url.includes("invidious.mirrors"))
          return json({ result: { data: { json: [{ uri: "https://open.example", cors: true, uptime: 99 }] } } });
        return json([{ title: "from-backup-directory" }]);
      }),
    );
    const result = await directRequest<Array<{ title: string }>>("/popular", undefined, {
      trpcUrl: "https://app.example/api/trpc",
    });
    expect(result[0].title).toBe("from-backup-directory");
  });
});

describe("directFallbackLink", () => {
  beforeEach(() => resetDirectCaches());
  afterEach(() => vi.unstubAllGlobals());

  const serverBlocked = () =>
    json(
      [
        {
          error: {
            json: {
              message: "No healthy Invidious mirror could serve this request. Try again shortly.",
              code: -32603,
              data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, path: "invidious.popular" },
            },
          },
        },
      ],
      500,
    );

  it("answers from the browser when the server cannot reach any mirror", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith("https://app.example/api/trpc/invidious.popular")) return serverBlocked();
      if (url.startsWith("https://api.invidious.io")) return json([row("open.example")]);
      if (url.startsWith("https://open.example/api/v1/popular")) return json([{ title: "Hello", videoId: "abc" }]);
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = createTRPCClient<AppRouter>({
      links: [directFallbackLink({ url: "https://app.example/api/trpc" })],
    });
    const result = (await client.invidious.popular.query({ region: "US" })) as Array<{ title: string }>;
    expect(result[0].title).toBe("Hello");
  });

  it("uses the server result when it works and never touches mirrors directly", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith("https://app.example/api/trpc/invidious.popular"))
        return json([{ result: { data: { json: [{ title: "from-server" }] } } }]);
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = createTRPCClient<AppRouter>({
      links: [directFallbackLink({ url: "https://app.example/api/trpc" })],
    });
    const result = (await client.invidious.popular.query({ region: "US" })) as Array<{ title: string }>;
    expect(result[0].title).toBe("from-server");
  });

  it("reports the server's error when the browser path fails as well", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.startsWith("https://app.example")) return serverBlocked();
        if (url.startsWith("https://api.invidious.io")) return json([row("blocked.example")]);
        return anubisHtml();
      }),
    );
    const client = createTRPCClient<AppRouter>({
      links: [directFallbackLink({ url: "https://app.example/api/trpc" })],
    });
    await expect(client.invidious.search.query({ query: "cats", type: "all" })).rejects.toThrow(
      /No healthy Invidious mirror/,
    );
  });

  it("fetches video metadata from the browser first so stream URLs match the visitor's IP", async () => {
    const serverCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.startsWith("https://app.example")) {
          serverCalls.push(url);
          return json([{ result: { data: { json: { videoId: "abc", unavailable: true } } } }]);
        }
        if (url.startsWith("https://api.invidious.io")) return json([row("open.example")]);
        if (url.startsWith("https://open.example/api/v1/videos/abc"))
          return json({ videoId: "abc", title: "T", formatStreams: [{ url: "https://cdn.example/v.mp4" }] });
        throw new Error(`unexpected fetch ${url}`);
      }),
    );
    const client = createTRPCClient<AppRouter>({
      links: [directFallbackLink({ url: "https://app.example/api/trpc" })],
    });
    const video = (await client.invidious.video.query({ id: "abc" })) as { title: string; unavailable?: boolean };
    expect(video.title).toBe("T");
    expect(video.unavailable).toBeUndefined();
    expect(serverCalls).toEqual([]);
  });

  it("asks the server when the browser cannot load the video, and keeps the unavailable marker if both fail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.startsWith("https://app.example"))
          return json([{ result: { data: { json: { videoId: "abc", unavailable: true } } } }]);
        if (url.startsWith("https://api.invidious.io")) return json([row("blocked.example")]);
        return anubisHtml();
      }),
    );
    const client = createTRPCClient<AppRouter>({
      links: [directFallbackLink({ url: "https://app.example/api/trpc" })],
    });
    const video = (await client.invidious.video.query({ id: "abc" })) as { unavailable?: boolean };
    expect(video.unavailable).toBe(true);
  });
});
