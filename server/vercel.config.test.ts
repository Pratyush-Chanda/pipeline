import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const vercelConfig = JSON.parse(
  readFileSync(fileURLToPath(new URL("../vercel.json", import.meta.url)), "utf8"),
) as {

  buildCommand?: string;
  outputDirectory?: string;
  rewrites?: Array<{ source?: string; destination?: string }>;
  functions?: Record<string, { runtime?: string; maxDuration?: number }>;
};

const apiEntry = readFileSync(
  fileURLToPath(new URL("../api/index.ts", import.meta.url)),
  "utf8",
);

describe("Vercel static deployment configuration", () => {
  it("builds and serves the Vite client output", () => {
    expect(vercelConfig.buildCommand).toBe("pnpm build:client");
    expect(vercelConfig.outputDirectory).toBe("dist/public");
  });

  it("falls back client-side routes to the static shell", () => {
    expect(vercelConfig.rewrites).toContainEqual({
      source: "/((?!api(?:/|$)).*)",
      destination: "/index.html",
    });
  });

  it("exports a valid Express serverless entry", () => {
    expect(apiEntry).toContain('import express from "express";');
    expect(apiEntry).toContain("export default app;");
    expect(apiEntry).toContain('app.disable("x-powered-by")');
  });

  it("registers the same-origin tRPC backend function", () => {
    expect(vercelConfig.functions?.["api/index.ts"]?.runtime).toBe("nodejs24.x");
    expect(vercelConfig.functions?.["api/index.ts"]?.maxDuration).toBe(60);
    expect(vercelConfig.rewrites).toContainEqual({
      source: "/api/trpc",
      destination: "/api",
    });
    expect(vercelConfig.rewrites).toContainEqual({
      source: "/api/trpc/:path*",
      destination: "/api",
    });
  });
});
