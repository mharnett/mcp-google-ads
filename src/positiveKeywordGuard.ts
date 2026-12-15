// Positive-keyword guardrail for google_ads_create_keywords: the reverse of
// negativeKeywordGuard.ts. Before a keyword is added, the manager reads the
// negatives already in place for its ad group (account-level lists, lists
// attached to the campaign, the campaign's negatives and the ad group's own
// negatives) and hands them in.
//
// Warn-only: a keyword an existing negative would block is reported in the
// tool result, never refused. The keyword is still written (PAUSED).
//
// "Blocks" uses the keyword's own text as the query, the way Google's
// conflicting-negatives check does, with negativeBlocksText: negatives get no
// close variants, so plurals and misspellings are not blocked.

import { negativeBlocksText, type ExistingNegative } from "./negativeKeywordGuard.js";

export interface PositiveKeywordInput {
  text: string;
  match_type: string;
}

/** Where the keywords are being added. */
export interface KeywordTarget {
  ad_group_id: string;
  /** The ad group's campaign; unknown when the lookup found no ad group. */
  campaign_id?: string;
}

export interface BlockedKeyword {
  keyword: PositiveKeywordInput;
  existing: ExistingNegative;
}

/** True when `existing` applies to the target ad group. */
function appliesToTarget(existing: ExistingNegative, target: KeywordTarget): boolean {
  return (
    existing.level === "account" ||
    (target.campaign_id !== undefined && existing.campaign_ids.includes(target.campaign_id)) ||
    existing.ad_group_ids.includes(target.ad_group_id)
  );
}

/** Every (keyword, existing negative) pair where the negative applies to the ad group and blocks the keyword, in input order. */
export function findBlockedKeywords(
  keywords: PositiveKeywordInput[],
  existing: ExistingNegative[],
  target: KeywordTarget
): BlockedKeyword[] {
  const applicable = existing.filter((e) => appliesToTarget(e, target));
  const out: BlockedKeyword[] = [];
  for (const keyword of keywords) {
    for (const e of applicable) {
      if (negativeBlocksText(e, keyword.text)) out.push({ keyword, existing: e });
    }
  }
  return out;
}

/** Conflicts listed in a verdict; the rest are counted. */
export const POSITIVE_CONFLICTS_LISTED = 10;

function blockedFinding({ keyword: k, existing: e }: BlockedKeyword): string {
  return (
    `keyword "${k.text}" [${k.match_type}] would be blocked by existing negative "${e.text}" [${e.match_type}] in ${e.source}: ` +
    `it will not serve until that negative is removed or narrowed`
  );
}

export interface PositiveKeywordGuardInput {
  keywords: PositiveKeywordInput[];
  existing: ExistingNegative[];
  target: KeywordTarget;
}

export interface PositiveKeywordGuardVerdict {
  checked_keywords: number;
  existing_negatives_checked: number;
  /** Distinct keywords at least one existing negative blocks. */
  blocked_keywords: number;
  /** The first POSITIVE_CONFLICTS_LISTED (keyword, negative) conflicts (also in warnings). */
  conflicts: string[];
  conflicts_total: number;
  warnings: string[];
}

/** Report the keywords being added that a negative already in place would block. Never throws for a conflict. */
export function evaluatePositiveKeywordGuard(input: PositiveKeywordGuardInput): PositiveKeywordGuardVerdict {
  const all = findBlockedKeywords(input.keywords, input.existing, input.target);
  const conflicts = all.slice(0, POSITIVE_CONFLICTS_LISTED).map(blockedFinding);
  const more = all.length - conflicts.length;
  return {
    checked_keywords: input.keywords.length,
    existing_negatives_checked: input.existing.length,
    blocked_keywords: new Set(all.map((b) => b.keyword)).size,
    conflicts,
    conflicts_total: all.length,
    warnings: [...conflicts, ...(more > 0 ? [`${more} more keyword/negative conflict(s) are not listed.`] : [])],
  };
}
