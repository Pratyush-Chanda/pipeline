import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { createCorsMiddleware, getAllowedCorsOrigins } from "./_core/cors";

function runCors(
  origin: string,
  method: string,
  allowedOrigins: string[] = getAllowedCorsOrigins(),
) {
  const req = {
    method,
    get: vi.fn(() => origin),
  } as unknown as Request;

  const res = {
    setHeader: vi.fn(),
    vary: vi.fn(),
    sendStatus: vi.fn(),
  } as unknown as Response;

  const next = vi.fn();
  createCorsMiddleware(allowedOrigins)(req, res, next);
  return { req, res, next };
}

describe("CORS origin allowlist", () => {
  it("allows the project's GitHub Pages origin and varies responses by Origin", () => {
    const { res, next } = runCors("https://pratyush-chanda.github.io", "GET");
    expect(res.setHeader).toHaveBeenCalledWith(
      "Access-Control-Allow-Origin",
      "https://pratyush-chanda.github.io",
    );
    expect(res.vary).toHaveBeenCalledWith("Origin");
    expect(next).toHaveBeenCalledOnce();
  });

  it("answers allowed preflight requests without passing them to tRPC", () => {
    const { res, next } = runCors("https://pages.example", "OPTIONS", [
      "https://pages.example",
    ]);
    expect(res.setHeader).toHaveBeenCalledWith(
      "Access-Control-Allow-Methods",
      "GET, POST, OPTIONS",
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects preflight requests from origins outside the allowlist", () => {
    const { res, next } = runCors("https://untrusted.example", "OPTIONS", [
      "https://pages.example",
    ]);
    expect(res.sendStatus).toHaveBeenCalledWith(403);
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("supports comma-separated custom deployment origins without a wildcard", () => {
    expect(
      getAllowedCorsOrigins("https://one.example, https://two.example"),
    ).toEqual(
      expect.arrayContaining(["https://one.example", "https://two.example"]),
    );
    expect(getAllowedCorsOrigins("*")).not.toContain("*");
  });
});
