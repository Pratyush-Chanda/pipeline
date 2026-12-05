# pipeline — Invidious video frontend

pipeline is a polished, responsive video discovery frontend powered by public Invidious mirrors. It provides a calmer YouTube-inspired experience with a discovery feed, URL-driven search, watch pages, related videos, local history, and local library controls.

## Architecture

The browser communicates only with typed tRPC procedures under `/api/trpc`. The server queries `https://api.invidious.io/instances.json`, filters for public HTTPS instances, checks candidate mirrors through `/api/v1/stats`, and selects the fastest healthy mirror. No API key is required, and no mirror directory configuration is bundled into the browser. A user can pin a currently listed mirror from the connection settings panel; that preference is stored locally in the browser. The server accepts only normalized, origin-only HTTPS mirrors that match the live public directory, rejects redirect responses, and caps upstream JSON response sizes. Arbitrary pasted mirror URLs are not accepted.

The watch page prefers direct media returned by Invidious and falls back only to the selected Invidious web interface. No YouTube-hosted embed is used, and thumbnails come only from Invidious responses (a neutral built-in placeholder is shown when none is provided).

## Local setup

Use Node.js 24.x and pnpm 10.x (`pnpm dev` and the build scripts use `cross-env`, so they also work in native Windows shells). Install dependencies with `pnpm install`, then start the app with `pnpm dev`. No API key or `INVIDIOUS_API` value is required. The server automatically discovers public mirrors and falls back to a healthy candidate when the preferred mirror cannot respond. After changing anything under `server/`, run `pnpm build:api` to regenerate the committed Vercel function bundle (`api/trpc/[procedure].js`). Run `pnpm check`, `pnpm test`, and `pnpm build` before committing changes.

## Mirror access and the browser fallback

Public Invidious instances often refuse requests from cloud datacenter IPs (HTTP 401/403 or a bot-protection page such as Anubis), so the Vercel function can end up with "No healthy Invidious mirror". For mirror data queries (popular, trending, search, video, channel, playlist) the client therefore tries the server first and, if the server cannot reach any mirror, repeats the same request from the visitor's browser against CORS-enabled mirrors listed in the public directory (`client/src/lib/invidiousDirect.ts`, wired in by `directFallbackLink.ts`). Normalization is shared with the server through `server/invidiousShared.ts`, so both paths return the same data. After one server failure the browser path is tried first for five minutes.

## GitHub and Vercel

Create a GitHub repository, add this project as its contents, and push the default branch. In Vercel, import the repository and deploy without API-key environment variables. The function runtime is pinned to Node.js 24.x, which is available on Vercel and remains a supported LTS line. The server-side mirror directory is public and requires no credential. Users can select **Automatic — fastest healthy mirror** or pin one of the currently healthy discovered mirrors from the pipeline settings control.

Subscriptions, saved items, and watch history are intentionally local to this browser; no cloud account or remote profile is required.

## Continuous integration

Every push and pull request runs the same verification pipeline on Node.js 24: frozen pnpm dependency installation, TypeScript checking, Vitest, the production server/client build, and a GitHub Pages client build. The workflow is defined in `.github/workflows/ci.yml`.

## Included routes

| Route | Purpose |
| --- | --- |
| `/` | Popular/discovery feed with category navigation |
| `/?tab=trending` | Invidious trending feed |
| `/search?q=...&type=video&page=1` | URL-driven search, type filters, and page navigation |
| `/watch/:videoId` | Invidious direct playback or Invidious web fallback, metadata, description, and related videos |
| `/channel/:channelId` | Channel header and video listing |
| `/playlist/:playlistId` | Playlist metadata and queue |
| `/history` | Local watch history |
| `/library` (alias `/playlists`) | Local saved library |
| `/subscriptions` | Local channel subscriptions stored in this browser |

Every path above renders the single `Home` page component, which picks the view itself; any other path shows the not-found page.

## Operational notes

The public directory and public instances can change availability and may enforce anti-abuse controls. pipeline uses request timeouts, short-lived directory caching, server-side health checks, automatic selection, and manual pinning to reduce unnecessary traffic. Search runs only after the user submits the form; typing does not trigger a request. If all candidates are unavailable, the interface presents a retry state rather than fabricating content.

## GitHub Pages

The linked repository `Pratyush-Chanda/pipeline` uses legacy branch-based Pages from `main` and `/`. To publish the static client there, run `pnpm build:pages` (it sets `GITHUB_PAGES=true` for you on every OS, including Windows), then copy the generated `dist/public/index.html` to `dist/public/404.html` for direct SPA routes and publish the contents of `dist/public` to the repository root (or use a `gh-pages` branch if you prefer a clean source branch). The Vite build uses `/pipeline/` when `GITHUB_PAGES=true`, and the client router uses that same base path. The API server allows the repository's GitHub Pages origin by default. For a custom frontend domain, add its exact HTTPS origin to the server's comma-separated `CORS_ALLOWED_ORIGINS` environment variable (for example, `https://video.example.com`). Do not use a wildcard origin.

GitHub Pages hosts the static interface but cannot run this project’s Express/tRPC server. Native API-powered feeds, search, metadata, and direct media therefore require a separate server deployment. For a build-time connection, set `VITE_API_ORIGIN` to that server’s HTTPS origin; the client will then call `${VITE_API_ORIGIN}/api/trpc` instead of the Pages domain. Alternatively, open pipeline’s mirror settings on the published site and enter the server origin under **Server connection**; it is stored locally and applied after reload. Use Pages for the static shell and the project hosting flow for the full server-backed application.

The directory format and endpoint behavior are documented by [Invidious Instances](https://docs.invidious.io/instances/) and the [Invidious API documentation](https://docs.invidious.io/api/).
