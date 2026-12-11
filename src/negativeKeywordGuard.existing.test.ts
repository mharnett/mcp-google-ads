/**
 * Negative-keyword guardrails against negatives already in place (pure logic):
 * account-level negative lists, shared lists, campaign and ad-group negatives.
 * No network, no client: every input is a plain object with fake ids.
 */

import { describe, expect, it } from "vitest";

import {
  evaluateNegativeGuard,
  existingNegativeConflicts,
  negativeCovers,
  sharedSetBlastRadius,
  type ExistingNegative,
  type NegativeTarget,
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

const accountList = (text: string, match_type: ExistingNegative["match_type"]): ExistingNegative => ({
  text,
  match_type,
  level: "account",
  source: "account-level negative list Example exclusions (id 71)",
  shared_set_id: "71",
  campaign_ids: [],
  ad_group_ids: [],
});
const campaignNeg = (text: string, match_type: ExistingNegative["match_type"], campaignId = "31"): ExistingNegative => ({
  text,
  match_type,
  level: "campaign",
  source: `campaign Example campaign (id ${campaignId})`,
  campaign_ids: [campaignId],
  ad_group_ids: [],
});
const adGroupNeg = (text: string, match_type: ExistingNegative["match_type"], adGroupId = "41"): ExistingNegative => ({
  text,
  match_type,
  level: "ad_group",
  source: `ad group Example ad group (id ${adGroupId})`,
  campaign_ids: [],
  ad_group_ids: [adGroupId],
});

const CAMPAIGN_31: NegativeTarget = { campaign_ids: ["31"] };
const AD_GROUP_41: NegativeTarget = { campaign_ids: ["31"], ad_group_id: "41" };

describe("negativeCovers: an existing negative already blocks every query the added one would", () => {
  it("a BROAD negative covers anything containing all of its words", () => {
    expect(negativeCovers({ text: "free", match_type: "BROAD" }, { text: "free trial", match_type: "BROAD" })).toBe(true);
    expect(negativeCovers({ text: "free", match_type: "BROAD" }, { text: "trial free", match_type: "PHRASE" })).toBe(true);
    expect(negativeCovers({ text: "free", match_type: "BROAD" }, { text: "free", match_type: "EXACT" })).toBe(true);
    expect(negativeCovers({ text: "free trial", match_type: "BROAD" }, { text: "free", match_type: "BROAD" })).toBe(false);
  });

  it("a PHRASE negative covers PHRASE and EXACT negatives that contain it in order, never BROAD", () => {
    expect(negativeCovers({ text: "free trial", match_type: "PHRASE" }, { text: "free trial download", match_type: "PHRASE" })).toBe(true);
    expect(negativeCovers({ text: "free trial", match_type: "PHRASE" }, { text: "get free trial", match_type: "EXACT" })).toBe(true);
    expect(negativeCovers({ text: "free trial", match_type: "PHRASE" }, { text: "trial free", match_type: "PHRASE" })).toBe(false);
    expect(negativeCovers({ text: "free trial", match_type: "PHRASE" }, { text: "free trial", match_type: "BROAD" })).toBe(false);
  });

  it("an EXACT negative covers only the same EXACT negative", () => {
    expect(negativeCovers({ text: "[Free Trial]", match_type: "EXACT" }, { text: "free trial", match_type: "EXACT" })).toBe(true);
    expect(negativeCovers({ text: "free trial", match_type: "EXACT" }, { text: "free trial", match_type: "PHRASE" })).toBe(false);
    expect(negativeCovers({ text: "free trial", match_type: "EXACT" }, { text: "free trial now", match_type: "EXACT" })).toBe(false);
  });

  it("an empty existing negative covers nothing", () => {
    expect(negativeCovers({ text: " ", match_type: "BROAD" }, { text: "free", match_type: "BROAD" })).toBe(false);
  });
});

describe("existingNegativeConflicts: negatives in place that already block a live keyword", () => {
  it("respects each negative's scope: account, its campaign, its ad group", () => {
    const positives = [
      kw("free scanner", { criterion_id: "1", campaign_id: "31", ad_group_id: "41" }),
      kw("free scanner", { criterion_id: "2", campaign_id: "32", ad_group_id: "42" }),
    ];
    expect(existingNegativeConflicts([accountList("free", "BROAD")], positives).map((c) => c.keyword.criterion_id)).toEqual(["1", "2"]);
    expect(existingNegativeConflicts([campaignNeg("free", "BROAD", "32")], positives).map((c) => c.keyword.criterion_id)).toEqual(["2"]);
    expect(existingNegativeConflicts([adGroupNeg("free", "BROAD", "41")], positives).map((c) => c.keyword.criterion_id)).toEqual(["1"]);
  });

  it("ignores REMOVED keywords", () => {
    expect(existingNegativeConflicts([accountList("free", "BROAD")], [kw("free scanner", { status: "REMOVED" })])).toEqual([]);
  });
});

describe("evaluateNegativeGuard with negatives already in place", () => {
  const base = {
    tool: "google_ads_add_campaign_negatives",
    entity: "campaign Example campaign (id 31)",
    negatives: [{ text: "free trial", match_type: "PHRASE" as const }],
    positives: [kw("data scanner")],
    target: CAMPAIGN_31,
  };

  it("warns, never refuses, when an account-level negative already covers the add, naming the list", () => {
    const v = evaluateNegativeGuard({ ...base, existing: [accountList("free", "BROAD")] });
    expect(v.override).toBe(false);
    expect(v.already_covered).toHaveLength(1);
    expect(v.already_covered[0]).toContain('"free trial" [PHRASE]');
    expect(v.already_covered[0]).toContain('"free" [BROAD]');
    expect(v.already_covered[0]).toContain("account-level negative list Example exclusions (id 71)");
    expect(v.warnings).toContain(v.already_covered[0]);
    expect(v.existing_negatives_checked).toBe(1);
  });

  it("an existing campaign negative covers a campaign add and an ad-group add in that campaign", () => {
    expect(evaluateNegativeGuard({ ...base, existing: [campaignNeg("free trial", "PHRASE")] }).already_covered).toHaveLength(1);
    expect(
      evaluateNegativeGuard({ ...base, target: AD_GROUP_41, existing: [campaignNeg("free trial", "PHRASE")] }).already_covered
    ).toHaveLength(1);
    expect(evaluateNegativeGuard({ ...base, existing: [campaignNeg("free trial", "PHRASE", "32")] }).already_covered).toEqual([]);
  });

  it("an ad-group negative covers that ad group only, never the whole campaign", () => {
    expect(evaluateNegativeGuard({ ...base, target: AD_GROUP_41, existing: [adGroupNeg("free trial", "PHRASE")] }).already_covered).toHaveLength(1);
    expect(evaluateNegativeGuard({ ...base, existing: [adGroupNeg("free trial", "PHRASE")] }).already_covered).toEqual([]);
  });

  it("a negative already in the same shared list covers the add; one on a single attached campaign does not", () => {
    const sameList: ExistingNegative = {
      text: "free trial",
      match_type: "PHRASE",
      level: "shared_list",
      source: "shared negative list Example list (id 91)",
      shared_set_id: "91",
      campaign_ids: ["31", "32"],
      ad_group_ids: [],
    };
    const listTarget: NegativeTarget = { campaign_ids: ["31", "32"], shared_set_id: "91" };
    expect(evaluateNegativeGuard({ ...base, target: listTarget, existing: [sameList] }).already_covered).toHaveLength(1);
    expect(evaluateNegativeGuard({ ...base, target: listTarget, existing: [campaignNeg("free trial", "PHRASE")] }).already_covered).toEqual([]);
  });

  it("only an account-level negative covers an add to an account-level list", () => {
    const accountTarget: NegativeTarget = { campaign_ids: [], account_level: true, shared_set_id: "72" };
    expect(evaluateNegativeGuard({ ...base, target: accountTarget, existing: [accountList("free", "BROAD")] }).already_covered).toHaveLength(1);
    expect(evaluateNegativeGuard({ ...base, target: accountTarget, existing: [campaignNeg("free", "BROAD")] }).already_covered).toEqual([]);
  });

  it("warns about a negative in place that already blocks a live keyword, and still allows the add", () => {
    const v = evaluateNegativeGuard({
      ...base,
      negatives: [{ text: "jobs", match_type: "PHRASE" }],
      positives: [kw("free data scanner", { criterion_id: "1" })],
      existing: [accountList("free", "BROAD")],
    });
    expect(v.override).toBe(false);
    expect(v.conflicts).toEqual([]);
    expect(v.existing_conflicts_total).toBe(1);
    expect(v.existing_conflicts[0]).toContain('existing negative "free" [BROAD]');
    expect(v.existing_conflicts[0]).toContain("account-level negative list Example exclusions (id 71)");
    expect(v.existing_conflicts[0]).toContain('"free data scanner"');
    expect(v.existing_conflicts[0]).toContain("Example ad group (id 41)");
    expect(v.warnings).toContain(v.existing_conflicts[0]);
  });

  it("caps the listed existing conflicts at 10 and says how many more", () => {
    const positives = Array.from({ length: 13 }, (_, i) => kw(`free scanner ${i}`, { criterion_id: String(i) }));
    const v = evaluateNegativeGuard({ ...base, negatives: [{ text: "jobs", match_type: "PHRASE" }], positives, existing: [accountList("free", "BROAD")] });
    expect(v.existing_conflicts_total).toBe(13);
    expect(v.existing_conflicts).toHaveLength(10);
    expect(v.warnings.some((w) => /3 more/.test(w))).toBe(true);
  });

  it("still refuses a new negative that blocks a live keyword, whatever is already in place", () => {
    expect(() =>
      evaluateNegativeGuard({
        ...base,
        negatives: [{ text: "data", match_type: "BROAD" }],
        existing: [accountList("free", "BROAD")],
      })
    ).toThrow(WriteGuardRefused);
  });

  it("without existing negatives the verdict carries empty fields (callers from #149 unchanged)", () => {
    const v = evaluateNegativeGuard({ ...base, target: undefined });
    expect(v.already_covered).toEqual([]);
    expect(v.existing_conflicts).toEqual([]);
    expect(v.existing_conflicts_total).toBe(0);
    expect(v.existing_negatives_checked).toBe(0);
  });
});

describe("sharedSetBlastRadius for a list attached at the account level", () => {
  it("says it applies to every campaign, with or without direct campaign attachments", () => {
    const r = sharedSetBlastRadius([], { accountLevel: true });
    expect(r.account_level).toBe(true);
    expect(r.summary).toMatch(/account level/);
    expect(r.summary).not.toMatch(/not attached/);
    expect(sharedSetBlastRadius([]).account_level).toBe(false);
  });
});
