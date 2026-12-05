import { describe, expect, it } from "vitest";
import { getTrpcUrl, normalizeApiOrigin } from "../client/src/lib/apiOrigin";

describe("GitHub Pages API origin", () => {
  it("uses the same-origin API locally", () => {
    expect(getTrpcUrl(undefined)).toBe("/api/trpc");
  });

  it("avoids the Pages origin when no server is configured", () => {
    expect(getTrpcUrl(undefined, true)).toBe("/__pipeline_server_required__");
  });

  it("normalizes a separately deployed server origin", () => {
    expect(getTrpcUrl("https://api.example.com/")).toBe("https://api.example.com/api/trpc");
  });
});

describe("normalizeApiOrigin", () => {
  it("accepts HTTPS origins and localhost HTTP", () => {
    expect(normalizeApiOrigin("https://api.example.com/")).toBe("https://api.example.com");
    expect(normalizeApiOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("rejects paths, credentials, queries, and non-HTTPS remote origins", () => {
    for (const bad of [
      "https://api.example.com/path",
      "https://user:pw@api.example.com",
      "https://api.example.com/?a=1",
      "http://api.example.com",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      expect(normalizeApiOrigin(bad)).toBeNull();
    }
  });
});
