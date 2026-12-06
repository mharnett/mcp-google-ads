import { describe, expect, it } from "vitest";

import { evaluateWriteGuard, guardReport, WriteGuardRefused } from "./writeGuardCheck.js";

const base = { tool: "google_ads_rename_campaign", entity: 'campaign "X" (id 1)' };

describe("evaluateWriteGuard", () => {
  it("no findings: proceeds, no override", () => {
    expect(evaluateWriteGuard({ ...base, findings: [] })).toEqual({ findings: [], override: false });
  });

  it("findings without an override: refuses, naming every reason and the way to override", () => {
    let err: unknown;
    try {
      evaluateWriteGuard({ ...base, findings: ["reason one", "reason two"] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(WriteGuardRefused);
    const msg = (err as Error).message;
    expect(msg).toContain("google_ads_rename_campaign");
    expect(msg).toContain('campaign "X" (id 1)');
    expect(msg).toContain("reason one");
    expect(msg).toContain("reason two");
    expect(msg).toContain("No write was made");
    expect(msg).toContain("confirm_override: true");
    expect((err as WriteGuardRefused).findings).toEqual(["reason one", "reason two"]);
  });

  it("confirm_override without a reason still refuses", () => {
    expect(() => evaluateWriteGuard({ ...base, findings: ["r"], confirmOverride: true, reason: "  " })).toThrow(
      /without a reason/
    );
  });

  it("confirm_override with a reason lets the write through as an override", () => {
    expect(evaluateWriteGuard({ ...base, findings: ["r"], confirmOverride: true, reason: "approved by owner" })).toEqual({
      findings: ["r"],
      override: true,
    });
  });
});

describe("guardReport", () => {
  it("says default-off when no policy file applies", () => {
    expect(guardReport({ source: "default-off", path: null }, [], [], false)).toEqual({
      source: "default-off",
      checked: [],
    });
  });

  it("lists checks, findings and override when a policy applies", () => {
    expect(
      guardReport({ source: "policy-file", path: "/c/google_ads/config/write_guards.json" }, ["url_lint"], ["f"], true)
    ).toEqual({
      source: "policy-file",
      policy_path: "/c/google_ads/config/write_guards.json",
      checked: ["url_lint"],
      findings: ["f"],
      override: true,
    });
  });
});
