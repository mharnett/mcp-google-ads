// Negative-keyword guardrails for google_ads_add_{campaign,adgroup,shared}_negatives.
//
// Pure logic, no client. The manager reads the positive keywords in scope
// (and, for a shared list, the campaigns it is attached to) and hands them in.
//
//   * A negative that would block an ENABLED or PAUSED positive keyword in
//     scope is refused (WriteGuardRefused) unless the caller passes
//     confirm_override: true and a non-empty reason. Same contract as the URL
//     lint and name-token guards (writeGuardCheck.ts).
//   * A one-word BROAD negative is a warning, never a refusal.
//   * A shared list reports its blast radius: the campaigns it applies to.
//
// "Blocks" uses the keyword's own text as the query, the way Google's
// conflicting-negatives check does. Negatives get no close variants, so
// tokens are compared whole and case-insensitively:
//   EXACT  - the same tokens in the same order, nothing else;
//   PHRASE - the negative's tokens appear contiguously, in order;
//   BROAD  - every negative token appears somewhere, any order.

import { evaluateWriteGuard } from "./writeGuardCheck.js";

export type NegativeMatchType = "BROAD" | "PHRASE" | "EXACT";

export interface NegativeInput {
  text: string;
  match_type: NegativeMatchType;
}

export interface PositiveKeyword {
  text: string;
  match_type: string;
  /** Enum name: ENABLED, PAUSED or REMOVED. */
  status: string;
  criterion_id: string;
  ad_group_id: string;
  ad_group_name: string;
  campaign_id: string;
  campaign_name: string;
}

export interface NegativeConflict {
  negative: NegativeInput;
  keyword: PositiveKeyword;
}

/** Positive keyword statuses a negative must not silently block. */
const GUARDED_STATUSES = new Set(["ENABLED", "PAUSED"]);

/** Lowercased whole-word tokens, without match-type punctuation or the retired broad-modifier "+". */
export function keywordTokens(text: string): string[] {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\[\]"+]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function containsContiguous(haystack: string[], needle: string[]): boolean {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((t, j) => haystack[i + j] === t)) return true;
  }
  return false;
}

/** True when `negative` would block a search for exactly `text`. */
export function negativeBlocksText(negative: NegativeInput, text: string): boolean {
  const neg = keywordTokens(negative.text);
  if (neg.length === 0) return false;
  const query = keywordTokens(text);
  switch (negative.match_type) {
    case "EXACT":
      return neg.length === query.length && neg.every((t, i) => query[i] === t);
    case "PHRASE":
      return containsContiguous(query, neg);
    case "BROAD": {
      const have = new Set(query);
      return neg.every((t) => have.has(t));
    }
    default:
      return false;
  }
}

/** Every ENABLED or PAUSED positive that one of `negatives` would block, in input order. */
export function findNegativeConflicts(negatives: NegativeInput[], positives: PositiveKeyword[]): NegativeConflict[] {
  const out: NegativeConflict[] = [];
  for (const negative of negatives) {
    for (const keyword of positives) {
      if (!GUARDED_STATUSES.has(keyword.status)) continue;
      if (negativeBlocksText(negative, keyword.text)) out.push({ negative, keyword });
    }
  }
  return out;
}

/** One warning per one-word BROAD negative: it blocks every query containing that word. */
export function oneWordBroadWarnings(negatives: NegativeInput[]): string[] {
  return negatives
    .filter((n) => n.match_type === "BROAD" && keywordTokens(n.text).length === 1)
    .map(
      (n) =>
        `"${keywordTokens(n.text)[0]}" is a one-word BROAD negative: it blocks every search containing that word, ` +
        `in any position. Consider PHRASE or EXACT, or a longer phrase.`
    );
}

/** A human-readable finding per conflict, naming the keyword, ad group and campaign. */
export function conflictFindings(conflicts: NegativeConflict[]): string[] {
  return conflicts.map(
    ({ negative, keyword: k }) =>
      `negative "${negative.text}" [${negative.match_type}] would block ${k.status} keyword "${k.text}" ` +
      `[${k.match_type}] (id ${k.criterion_id}) in ad group ${k.ad_group_name} (id ${k.ad_group_id}), ` +
      `campaign ${k.campaign_name} (id ${k.campaign_id})`
  );
}

export interface AttachedCampaign {
  campaign_id: string;
  campaign_name: string;
  /** Enum name: ENABLED or PAUSED (REMOVED campaigns are filtered out before this). */
  campaign_status: string;
}

export interface BlastRadius {
  campaigns_attached: number;
  enabled_campaigns: number;
  paused_campaigns: number;
  campaigns: Array<{ name: string; id: string; status: string }>;
  summary: string;
}

/** How far a shared negative list reaches: the campaigns it is attached to, by status. */
export function sharedSetBlastRadius(rows: AttachedCampaign[]): BlastRadius {
  const campaigns = rows.map((r) => ({ name: r.campaign_name, id: r.campaign_id, status: r.campaign_status }));
  const enabled = campaigns.filter((c) => c.status === "ENABLED").length;
  const paused = campaigns.filter((c) => c.status === "PAUSED").length;
  const n = campaigns.length;
  const summary =
    n === 0
      ? "This list is not attached to any campaign: the negatives block nothing until it is linked."
      : `This list applies to ${n} campaign${n === 1 ? "" : "s"} (${enabled} enabled, ${paused} paused).`;
  return { campaigns_attached: n, enabled_campaigns: enabled, paused_campaigns: paused, campaigns, summary };
}

export interface NegativeGuardInput {
  tool: string;
  entity: string;
  negatives: NegativeInput[];
  positives: PositiveKeyword[];
  confirmOverride?: boolean;
  reason?: string;
}

export interface NegativeGuardVerdict {
  checked_keywords: number;
  conflicts: NegativeConflict[];
  findings: string[];
  warnings: string[];
  /** True only when conflicts existed and confirm_override + reason let the write through. */
  override: boolean;
}

/**
 * Decide whether the negatives may be written. Throws WriteGuardRefused when
 * one blocks a positive in scope and no override with a reason was passed.
 */
export function evaluateNegativeGuard(input: NegativeGuardInput): NegativeGuardVerdict {
  const conflicts = findNegativeConflicts(input.negatives, input.positives);
  const findings = conflictFindings(conflicts);
  const verdict = evaluateWriteGuard({
    tool: input.tool,
    entity: input.entity,
    findings,
    confirmOverride: input.confirmOverride,
    reason: input.reason,
  });
  return {
    checked_keywords: input.positives.filter((k) => GUARDED_STATUSES.has(k.status)).length,
    conflicts,
    findings,
    warnings: oneWordBroadWarnings(input.negatives),
    override: verdict.override,
  };
}
