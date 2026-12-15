/**
 * Positive-keyword guardrail (pure logic): a keyword being added that a
 * negative already in place would block. Warn-only; Google's negative match
 * semantics, with no close variants for negatives.
 */

import { describe, expect, it } from "vitest";

import type { ExistingNegative } from "./negativeKeywordGuard.js";
import {
  POSITIVE_CONFLICTS_LISTED,
  evaluatePositiveKeywordGuard,
  findBlockedKeywords,
  type KeywordTarget,
} from "./positiveKeywordGuard.js";

const TARGET: KeywordTarget = { ad_group_id: "41", campaign_id: "31" };

function neg(text: string, match_type: ExistingNegative["match_type"], over: Partial<ExistingNegative> = {}): ExistingNegative {
  return {
    text,
    match_type,
    level: "campaign",
    source: "campaign Example campaign 31 (id 31)",
    campaign_ids: ["31"],
    ad_group_ids: [],
    ...over,
  };
}

const kw = (text: string, match_type = "PHRASE") => ({ text, match_type });

describe("findBlockedKeywords: Google's negative match semantics", () => {
  it("BROAD negative blocks a keyword containing all its words, in any order", () => {
    const hits = findBlockedKeywords([kw("scanner free download")], [neg("free scanner", "BROAD")], TARGET);
    expect(hits).toHaveLength(1);
  });

  it("BROAD negative does not block when a word is missing", () => {
    expect(findBlockedKeywords([kw("free download")], [neg("free scanner", "BROAD")], TARGET)).toEqual([]);
  });

  it("PHRASE negative blocks only contiguous, in-order words", () => {
    expect(findBlockedKeywords([kw("best free scanner")], [neg("free scanner", "PHRASE")], TARGET)).toHaveLength(1);
    expect(findBlockedKeywords([kw("scanner free")], [neg("free scanner", "PHRASE")], TARGET)).toEqual([]);
    expect(findBlockedKeywords([kw("free data scanner")], [neg("free scanner", "PHRASE")], TARGET)).toEqual([]);
  });

  it("EXACT negative blocks only the identical words", () => {
    expect(findBlockedKeywords([kw("Free Scanner", "EXACT")], [neg("free scanner", "EXACT")], TARGET)).toHaveLength(1);
    expect(findBlockedKeywords([kw("free scanner tool")], [neg("free scanner", "EXACT")], TARGET)).toEqual([]);
  });

  it("applies no close variants: plurals and misspellings are not blocked", () => {
    expect(findBlockedKeywords([kw("scanners")], [neg("scanner", "BROAD")], TARGET)).toEqual([]);
    expect(findBlockedKeywords([kw("freeware")], [neg("free", "PHRASE")], TARGET)).toEqual([]);
    expect(findBlockedKeywords([kw("scaner")], [neg("scanner", "EXACT")], TARGET)).toEqual([]);
  });

  it("ignores match-type punctuation in the keyword text", () => {
    expect(findBlockedKeywords([kw("[free scanner]", "EXACT")], [neg("free scanner", "EXACT")], TARGET)).toHaveLength(1);
  });
});

describe("findBlockedKeywords: scope", () => {
  it("an account-level negative applies to every ad group", () => {
    const e = neg("free", "BROAD", { level: "account", campaign_ids: [], source: "account-level negative list X (id 71)" });
    expect(findBlockedKeywords([kw("free scanner")], [e], TARGET)).toHaveLength(1);
  });

  it("a campaign negative or campaign-attached list applies only to its campaign", () => {
    const own = neg("free", "BROAD", { campaign_ids: ["31"] });
    const other = neg("free", "BROAD", { campaign_ids: ["32"] });
    const list = neg("free", "BROAD", { level: "shared_list", shared_set_id: "92", campaign_ids: ["31"] });
    expect(findBlockedKeywords([kw("free scanner")], [own], TARGET)).toHaveLength(1);
    expect(findBlockedKeywords([kw("free scanner")], [list], TARGET)).toHaveLength(1);
    expect(findBlockedKeywords([kw("free scanner")], [other], TARGET)).toEqual([]);
  });

  it("an ad-group negative applies only to its own ad group", () => {
    const own = neg("free", "BROAD", { level: "ad_group", campaign_ids: [], ad_group_ids: ["41"] });
    const sibling = neg("free", "BROAD", { level: "ad_group", campaign_ids: [], ad_group_ids: ["42"] });
    expect(findBlockedKeywords([kw("free scanner")], [own], TARGET)).toHaveLength(1);
    expect(findBlockedKeywords([kw("free scanner")], [sibling], TARGET)).toEqual([]);
  });

  it("a campaign negative does not apply when the ad group's campaign is unknown", () => {
    expect(findBlockedKeywords([kw("free scanner")], [neg("free", "BROAD")], { ad_group_id: "41" })).toEqual([]);
  });
});

describe("evaluatePositiveKeywordGuard", () => {
  it("names the keyword, the negative and where the negative lives, and counts blocked keywords", () => {
    const v = evaluatePositiveKeywordGuard({
      keywords: [kw("free scanner"), kw("data scanner", "EXACT")],
      existing: [
        neg("free", "BROAD", { level: "account", campaign_ids: [], source: "account-level negative list Example exclusions (id 71)" }),
        neg("free scanner", "PHRASE"),
      ],
      target: TARGET,
    });
    expect(v.checked_keywords).toBe(2);
    expect(v.existing_negatives_checked).toBe(2);
    expect(v.blocked_keywords).toBe(1);
    expect(v.conflicts_total).toBe(2);
    expect(v.conflicts[0]).toBe(
      'keyword "free scanner" [PHRASE] would be blocked by existing negative "free" [BROAD] in account-level negative list Example exclusions (id 71): ' +
        "it will not serve until that negative is removed or narrowed"
    );
    expect(v.warnings).toEqual(v.conflicts);
  });

  it("is clean when nothing blocks the keywords", () => {
    const v = evaluatePositiveKeywordGuard({ keywords: [kw("data scanner")], existing: [neg("free", "BROAD")], target: TARGET });
    expect(v.blocked_keywords).toBe(0);
    expect(v.conflicts).toEqual([]);
    expect(v.warnings).toEqual([]);
  });

  it("lists the first POSITIVE_CONFLICTS_LISTED conflicts and counts the rest", () => {
    const keywords = Array.from({ length: POSITIVE_CONFLICTS_LISTED + 3 }, (_, i) => kw(`free scanner ${i}`));
    const v = evaluatePositiveKeywordGuard({ keywords, existing: [neg("free", "BROAD")], target: TARGET });
    expect(v.conflicts).toHaveLength(POSITIVE_CONFLICTS_LISTED);
    expect(v.conflicts_total).toBe(POSITIVE_CONFLICTS_LISTED + 3);
    expect(v.warnings.at(-1)).toBe("3 more keyword/negative conflict(s) are not listed.");
  });
});
