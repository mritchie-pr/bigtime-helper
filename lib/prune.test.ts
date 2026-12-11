import { describe, expect, it } from "vitest";
import { isStaleId } from "./prune";

describe("isStaleId", () => {
  const start = "2026-12-03";
  it("flags ids from days well before the range", () => {
    expect(isStaleId("git:org/repo:23124-branch:2026-12-01", start)).toBe(true);
    expect(isStaleId("manual:2026-12-01:1765400000000", start)).toBe(true);
    expect(isStaleId("org/repo#11789@2026-11-30T20:00:00Z", start)).toBe(true);
  });
  it("keeps ids in or near the range (one day of slack)", () => {
    expect(isStaleId("git:org/repo:b:2026-12-02", start)).toBe(false);
    expect(isStaleId("git:org/repo:b:2026-12-03", start)).toBe(false);
    expect(isStaleId("manual:2026-12-09:1", start)).toBe(false);
  });
  it("never flags ids without a date", () => {
    expect(isStaleId("abc123", start)).toBe(false);
  });
});
