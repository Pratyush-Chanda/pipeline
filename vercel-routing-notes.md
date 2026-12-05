# Vercel routing notes

The deployment uses one dynamic function plus a static SPA shell:

- `api/trpc/[procedure].js` is a **generated, committed bundle** of `server/vercel-handler.ts` (an Express app that mounts the tRPC router at `/api/trpc`). Regenerate it with `pnpm build:api` after changing anything under `server/`; the Vercel build command also runs it. It is bundled because Vercel runs the function as strict Node ESM, where extensionless relative imports fail with `ERR_MODULE_NOT_FOUND` (this crashed the function in production). Vercel discovers functions in the root `api` directory, and the bracketed filename keeps the procedure segment (for example `/api/trpc/invidious.popular`) intact. `maxDuration` is set to 60 seconds in `vercel.json`.
- `vercel.json` builds the function bundle and the client (`pnpm build:api && pnpm build:client`) into `dist/public` and rewrites every path that does **not** start with `api` to `/index.html`, so client-side routes work on refresh while API requests reach the function.

## History

An earlier attempt used a catch-all rewrite (`/(.*)` → `/index.html`). That rewrite intercepted `/api/trpc/...` and returned the SPA HTML with HTTP 200 instead of JSON. Root-level and `api/trpc/[...path].ts` function layouts also returned 404 `NOT_FOUND` on the live deployment. The current layout (dynamic `[procedure].ts` plus the negative-lookahead rewrite) is what `server/vercel.config.test.ts` pins down.

## References

- https://vercel.com/docs/project-configuration/vercel-json (`functions` globs, `rewrites`; `functions` cannot be combined with legacy `builds`)
- https://vercel.com/docs/frameworks/frontend/vite (SPA rewrites to `/index.html`)
