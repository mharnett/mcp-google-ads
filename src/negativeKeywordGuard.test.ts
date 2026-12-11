/**
 * Negative-keyword guardrails (pure logic). No network, no client: every
 * input is a plain object with fake ids.
 */

import { describe, expect, it } from "vitest";

import {
  evaluateNegativeGuard,
  findNegativeConflicts,
  keywordTokens,
  negativeBlocksText,
  oneWordBroadWarnings,
  sharedSetBlastRadius,
  type PositiveKeyword,
} from "./negativeKeywordGuard.js";
import { WriteGuardRefused } from "./writeGuardCheck.js";

function kw(text: string, extra: Partial<PositiveKeyword> = {}): PositiveKeyword {
  return {
    text,
    match_type: "PHRASE",
    status: "ENABLED",
    criterion_id: "9001",
    ad_group_id: "41",
    ad_group_name: "Example ad group",
    campaign_id: "31",
    campaign_name: "Example campaign",
    ...extra,
  };
}

describe("keywordTokens", () => {
  it("lowercases, strips match-type punctuation and the old broad-modifier +, collapses spaces", () => {
    expect(keywordTokens("  [Data  Loss]  ")).toEqual(["data", "loss"]);
    expect(keywordTokens('"Data Loss Prevention"')).toEqual(["data", "loss", "prevention"]);
    expect(keywordTokens("+data +loss")).toEqual(["data", "loss"]);
  });
});

describe("negativeBlocksText: negative match type vs the keyword's text as a query", () => {
  it("EXACT blocks only the identical token sequence", () => {
    expect(negativeBlocksText({ text: "data loss", match_type: "EXACT" }, "Data Loss")).toBe(true);
    expect(negativeBlocksText({ text: "data loss", match_type: "EXACT" }, "data loss prevention")).toBe(false);
    expect(negativeBlocksText({ text: "data loss", match_type: "EXACT" }, "loss data")).toBe(false);
  });

  it("PHRASE blocks when its tokens appear contiguously and in order", () => {
    expect(negativeBlocksText({ text: "data loss", match_type: "PHRASE" }, "best data loss software")).toBe(true);
    expect(negativeBlocksText({ text: "data loss", match_type: "PHRASE" }, "loss data")).toBe(false);
    expect(negativeBlocksText({ text: "data loss", match_type: "PHRASE" }, "data and loss")).toBe(false);
  });

  it("BROAD blocks when every token appears, any order", () => {
    expect(negativeBlocksText({ text: "loss data", match_type: "BROAD" }, "data and loss tools")).toBe(true);
    expect(negativeBlocksText({ text: "data free", match_type: "BROAD" }, "data loss")).toBe(false);
  });

  it("matches whole words only, never a substring (negatives get no close variants)", () => {
    expect(negativeBlocksText({ text: "free", match_type: "BROAD" }, "freeware scanner")).toBe(false);
    expect(negativeBlocksText({ text: "tool", match_type: "PHRASE" }, "tools for data")).toBe(false);
  });

  it("an empty negative blocks nothing", () => {
    expect(negativeBlocksText({ text: "  ", match_type: "BROAD" }, "data loss")).toBe(false);
  });
});

describe("findNegativeConflicts", () => {
  it("returns each blocked ENABLED or PAUSED positive with the negative that blocks it", () => {
    const conflicts = findNegativeConflicts(
      [{ text: "free", match_type: "PHRASE" }],
      [kw("free data scanner", { criterion_id: "1" }), kw("paid scanner", { criterion_id: "2" }), kw("free trial", { criterion_id: "3", status: "PAUSED" })],
    );
    expect(conflicts.map((c) => c.keyword.criterion_id)).toEqual(["1", "3"]);
    expect(conflicts[0].negative).toEqual({ text: "free", match_type: "PHRASE" });
  });

  it("ignores REMOVED positives", () => {
    expect(findNegativeConflicts([{ text: "free", match_type: "BROAD" }], [kw("free scanner", { status: "REMOVED" })])).toEqual([]);
  });
});

describe("oneWordBroadWarnings", () => {
  it("warns on a one-word BROAD negative only", () => {
    const w = oneWordBroadWarnings([
      { text: "free", match_type: "BROAD" },
      { text: "free", match_type: "PHRASE" },
      { text: "free trial", match_type: "BROAD" },
      { text: "[jobs]", match_type: "EXACT" },
    ]);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('"free"');
    expect(w[0]).toMatch(/one-word BROAD/);
  });
});

describe("sharedSetBlastRadius", () => {
  it("counts attached campaigns by status and names each", () => {
    const r = sharedSetBlastRadius([
      { campaign_id: "31", campaign_name: "Example A", campaign_status: "ENABLED" },
      { campaign_id: "32", campaign_name: "Example B", campaign_status: "PAUSED" },
      { campaign_id: "33", campaign_name: "Example C", campaign_status: "ENABLED" },
    ]);
    expect(r.campaigns_attached).toBe(3);
    expect(r.enabled_campaigns).toBe(2);
    expect(r.paused_campaigns).toBe(1);
    expect(r.campaigns).toEqual([
      { name: "Example A", id: "31", status: "ENABLED" },
      { name: "Example B", id: "32", status: "PAUSED" },
      { name: "Example C", id: "33", status: "ENABLED" },
    ]);
    expect(r.summary).toBe("This list applies to 3 campaigns (2 enabled, 1 paused).");
  });

  it("says so when the list is attached to nothing", () => {
    const r = sharedSetBlastRadius([]);
    expect(r.campaigns_attached).toBe(0);
    expect(r.summary).toMatch(/not attached to any campaign/);
  });
});

describe("evaluateNegativeGuard", () => {
  const base = {
    tool: "google_ads_add_campaign_negatives",
    entity: "campaign Example campaign (id 31)",
    negatives: [{ text: "free", match_type: "PHRASE" as const }],
    positives: [kw("free data scanner", { criterion_id: "1" })],
  };

  it("refuses a negative that blocks a positive, naming the keyword, ad group and campaign", () => {
    let err: unknown;
    try {
      evaluateNegativeGuard(base);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(WriteGuardRefused);
    const msg = (err as Error).message;
    expect(msg).toContain('"free" [PHRASE]');
    expect(msg).toContain('"free data scanner"');
    expect(msg).toContain("Example ad group (id 41)");
    expect(msg).toContain("Example campaign (id 31)");
    expect(msg).toContain("No write was made");
    expect(msg).toContain("confirm_override");
  });

  it("refuses confirm_override without a reason", () => {
    expect(() => evaluateNegativeGuard({ ...base, confirmOverride: true, reason: "  " })).toThrow(/reason/);
  });

  it("lets confirm_override plus a reason through, flagged as an override", () => {
    const v = evaluateNegativeGuard({ ...base, confirmOverride: true, reason: "retiring that keyword" });
    expect(v.override).toBe(true);
    expect(v.conflicts).toHaveLength(1);
  });

  it("passes a non-conflicting negative, still carrying the one-word BROAD warning", () => {
    const v = evaluateNegativeGuard({ ...base, negatives: [{ text: "jobs", match_type: "BROAD" }] });
    expect(v.override).toBe(false);
    expect(v.conflicts).toEqual([]);
    expect(v.findings).toEqual([]);
    expect(v.warnings).toHaveLength(1);
    expect(v.checked_keywords).toBe(1);
  });
});
