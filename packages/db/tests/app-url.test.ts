import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveAppBaseUrl, buildAppUrl } from "../src/app-url";

const VARS = [
  "APP_BASE_URL",
  "NEXT_PUBLIC_APP_URL",
  "VERCEL_PROJECT_PRODUCTION_URL",
  "VERCEL_URL",
] as const;

describe("resolveAppBaseUrl", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {};
    for (const v of VARS) {
      saved[v] = process.env[v];
      delete process.env[v];
    }
  });

  afterEach(() => {
    for (const v of VARS) {
      if (saved[v] === undefined) delete process.env[v];
      else process.env[v] = saved[v];
    }
  });

  it("prefers APP_BASE_URL and strips trailing slashes", () => {
    process.env.APP_BASE_URL = "https://app.example.com/";
    expect(resolveAppBaseUrl()).toBe("https://app.example.com");
  });

  it("falls back to NEXT_PUBLIC_APP_URL", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://public.example.com";
    expect(resolveAppBaseUrl()).toBe("https://public.example.com");
  });

  it("prefixes https:// onto bare Vercel hosts", () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "onelegal.si";
    expect(resolveAppBaseUrl()).toBe("https://onelegal.si");
  });

  it("uses VERCEL_URL when no production domain is set", () => {
    process.env.VERCEL_URL = "aegis-abc123.vercel.app";
    expect(resolveAppBaseUrl()).toBe("https://aegis-abc123.vercel.app");
  });

  it("never returns a host-less value — falls back to the production host", () => {
    const base = resolveAppBaseUrl();
    expect(base).toMatch(/^https:\/\/[^/]+$/);
    expect(base).toBe("https://onelegal.si");
  });

  it("buildAppUrl always yields an absolute URL with a host", () => {
    const url = buildAppUrl("/sign/tok_123");
    expect(url).toBe("https://onelegal.si/sign/tok_123");
    // The regression this guards: no `http:///sign/...` (empty host).
    expect(url).not.toMatch(/\/\/\//);
  });

  it("buildAppUrl tolerates a path without a leading slash", () => {
    process.env.APP_BASE_URL = "https://app.example.com";
    expect(buildAppUrl("sign/x")).toBe("https://app.example.com/sign/x");
  });
});
