import { describe, expect, it } from "vitest";

import { isMessage } from "../messages";
import { handleMessage } from "./handler";

describe("handleMessage", () => {
  it("answers PING with PONG", () => {
    expect(handleMessage({ type: "PING" })).toEqual({ type: "PONG" });
  });
});

describe("isMessage", () => {
  it("accepts a known message", () => {
    expect(isMessage({ type: "PING" })).toBe(true);
  });

  it.each([null, undefined, "PING", 42, {}, { type: "UNKNOWN" }])("rejects %j", (value) => {
    expect(isMessage(value)).toBe(false);
  });
});
