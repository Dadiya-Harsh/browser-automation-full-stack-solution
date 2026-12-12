import { describe, expect, it } from "vitest";

import { INSECURE_URL_MESSAGE, sitePermissionPattern, validateBackendUrl } from "./url";

describe("validateBackendUrl", () => {
  it("accepts http and https and returns the origin pattern", () => {
    expect(validateBackendUrl(" http://localhost:8080/api ")).toEqual({
      ok: true,
      origin: "http://localhost:8080",
      permissionPattern: "http://localhost:8080/*",
    });
    expect(validateBackendUrl("https://dash.example.com")).toMatchObject({ ok: true });
  });

  it("allows plain http only for loopback hosts", () => {
    for (const url of ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"]) {
      expect(validateBackendUrl(url)).toMatchObject({ ok: true });
    }
    for (const url of ["http://dash.example.com", "http://192.168.1.20:8080"]) {
      expect(validateBackendUrl(url)).toEqual({ ok: false, reason: INSECURE_URL_MESSAGE });
    }
  });

  it.each(["", "   ", "not a url", "ftp://example.com", "javascript:alert(1)"])("rejects %j", (raw) => {
    expect(validateBackendUrl(raw)).toMatchObject({ ok: false });
  });
});

describe("sitePermissionPattern", () => {
  it("returns origin wildcard for http and https URLs", () => {
    expect(sitePermissionPattern("https://harshdadiya.in/contact?step=1")).toBe(
      "https://harshdadiya.in/*",
    );
    expect(sitePermissionPattern("http://localhost:8090/candidates/new")).toBe(
      "http://localhost:8090/*",
    );
  });

  it("returns null for non-http(s) or invalid URLs", () => {
    expect(sitePermissionPattern("file:///tmp/test.html")).toBeNull();
    expect(sitePermissionPattern("chrome://settings")).toBeNull();
    expect(sitePermissionPattern("not a url")).toBeNull();
  });
});
