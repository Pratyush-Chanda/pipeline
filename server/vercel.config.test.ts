import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readJson = (relativePath: string) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8"),
  ) as Record<string, any>;

const vercelConfig = readJson("../vercel.json") as {
  buildCommand?: string;
  outputDirectory?: string;
  rewrites?: Array<{ source?: string; destination?: string }>;
  functions?: Record<string, { runtime?: string; maxDuration?: number }>;
};

const packageConfig = readJson("../package.json") as {
  engines?: { node?: string };
};

const apiEntry = readFileSync(
  fileURLToPath(new URL("../api/trpc/[procedure].ts", import.meta.url)),
  "utf8",
);

const serverRuntimeModules = [
  "../server/routers.ts",
  "../server/_core/trpc.ts",
  "../server/_core/sdk.ts",
  "../server/_core/oauth.ts",
].map((relativePath) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8"),
);

describe("Vercel deployment configuration", () => {
  it("builds and serves the Vite client output", () => {
    expect(vercelConfig.buildCommand).toBe("pnpm build:client");
    expect(vercelConfig.outputDirectory).toBe("dist/public");
  });

  it("falls back client-side routes to the static shell", () => {
    expect(vercelConfig.rewrites).toEqual([
      {
        source: "/((?!api(?:/|$)).*)",
        destination: "/index.html",
      },
    ]);
  });

  it("exports a tRPC Express handler mounted at the public API path", () => {
    expect(apiEntry).toContain('import express from "express";');
    expect(apiEntry).toContain('app.use(\n  "/api/trpc",');
    expect(apiEntry).toContain("createExpressMiddleware({");
    expect(apiEntry).toContain("export default app;");
    expect(apiEntry).toContain('app.disable("x-powered-by")');
  });

  it("uses a dynamic Vercel function so procedure paths are preserved", () => {
    expect(packageConfig.engines?.node).toBe("24.x");
    expect(vercelConfig.functions?.["api/trpc/[procedure].ts"]?.runtime).toBeUndefined();
    expect(vercelConfig.functions?.["api/trpc/[procedure].ts"]?.maxDuration).toBe(60);
  });

  it("does not use tsconfig path aliases in the server runtime import graph", () => {
    for (const source of serverRuntimeModules) {
      expect(source).not.toContain('from "@shared/');
      expect(source).not.toContain("from '@shared/");
    }
  });
});
