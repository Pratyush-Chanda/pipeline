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
  fileURLToPath(new URL("./vercel-handler.ts", import.meta.url)),
  "utf8",
);

const bundledFunction = readFileSync(
  fileURLToPath(new URL("../api/trpc/[procedure].js", import.meta.url)),
  "utf8",
);

const serverRuntimeModules = [
  "../server/routers.ts",
  "../server/_core/trpc.ts",
].map((relativePath) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8"),
);

describe("Vercel deployment configuration", () => {
  it("builds and serves the Vite client output", () => {
    expect(vercelConfig.buildCommand).toBe("pnpm build:api && pnpm build:client");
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
    expect(vercelConfig.functions?.["api/trpc/[procedure].js"]?.runtime).toBeUndefined();
    expect(vercelConfig.functions?.["api/trpc/[procedure].js"]?.maxDuration).toBe(60);
  });

  it("does not use tsconfig path aliases in the server runtime import graph", () => {
    for (const source of serverRuntimeModules) {
      expect(source).not.toContain('from "@shared/');
      expect(source).not.toContain("from '@shared/");
    }
  });

  it("ships the function as one bundle with no relative imports", () => {
    // Vercel runs the file as strict Node ESM; an extensionless or missing
    // relative import crashes the function at load (ERR_MODULE_NOT_FOUND).
    expect(bundledFunction).toContain("export {");
    expect(bundledFunction).not.toMatch(/from\s+["']\.{1,2}\//);
    expect(bundledFunction).not.toMatch(/import\(["']\.{1,2}\//);
  });
});
