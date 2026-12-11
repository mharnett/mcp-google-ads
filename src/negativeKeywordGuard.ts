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
//   * A shared list reports its blast radius: the campaigns it applies to,
//     or the whole account when the list is attached at the account level.
//   * Negatives already in place (account-level lists, shared lists, campaign
//     and ad-group negatives) are checked too, as warnings, never refusals:
//     an add that an existing negative already covers, and an existing
//     negative that already blocks a live keyword in scope.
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

/** A negative already in place, with the scope it applies to. */
export interface ExistingNegative extends NegativeInput {
  level: "account" | "shared_list" | "campaign" | "ad_group";
  /** Human-readable owner, e.g. "campaign Example (id 31)". */
  source: string;
  shared_set_id?: string;
  /** Campaigns it applies to (campaign negatives, campaign-attached lists). Ignored for level "account". */
  campaign_ids: string[];
  /** Ad groups it applies to (ad-group negatives). */
  ad_group_ids: string[];
}

/** Where the negatives being added will apply. */
export interface NegativeTarget {
  /** Campaigns the add applies to: the campaign, the ad group's campaign, or a shared list's attached campaigns. */
  campaign_ids: string[];
  /** Set for an ad-group add. */
  ad_group_id?: string;
  /** Set for a shared-list add. */
  shared_set_id?: string;
  /** The shared list is attached at the account level: the add applies to every campaign. */
  account_level?: boolean;
}

/**
 * True when `existing` already blocks every search `added` would block, so the
 * add changes nothing (same scope assumed; see existingCoversTarget).
 *   BROAD  existing - all its words are among the added negative's words;
 *   PHRASE existing - its words sit contiguously, in order, in a PHRASE or EXACT add;
 *   EXACT  existing - only the identical EXACT add.
 */
export function negativeCovers(existing: NegativeInput, added: NegativeInput): boolean {
  const e = keywordTokens(existing.text);
  if (e.length === 0) return false;
  const a = keywordTokens(added.text);
  switch (existing.match_type) {
    case "BROAD": {
      const have = new Set(a);
      return e.every((t) => have.has(t));
    }
    case "PHRASE":
      return (added.match_type === "PHRASE" || added.match_type === "EXACT") && containsContiguous(a, e);
    case "EXACT":
      return added.match_type === "EXACT" && e.length === a.length && e.every((t, i) => a[i] === t);
    default:
      return false;
  }
}

/** True when `existing` applies everywhere the add will apply. */
function existingCoversTarget(existing: ExistingNegative, target: NegativeTarget): boolean {
  if (existing.level === "account") return true;
  if (target.shared_set_id && existing.shared_set_id === target.shared_set_id) return true;
  if (target.account_level) return false;
  if (target.ad_group_id) {
    return existing.ad_group_ids.includes(target.ad_group_id) || target.campaign_ids.some((c) => existing.campaign_ids.includes(c));
  }
  return target.campaign_ids.length > 0 && target.campaign_ids.every((c) => existing.campaign_ids.includes(c));
}

/** True when `existing` applies to the ad group `keyword` sits in. */
function existingAppliesToKeyword(existing: ExistingNegative, keyword: PositiveKeyword): boolean {
  return (
    existing.level === "account" ||
    existing.campaign_ids.includes(keyword.campaign_id) ||
    existing.ad_group_ids.includes(keyword.ad_group_id)
  );
}

export interface ExistingConflict {
  existing: ExistingNegative;
  keyword: PositiveKeyword;
}

/** ENABLED or PAUSED positives a negative already in place blocks, within that negative's own scope. */
export function existingNegativeConflicts(existing: ExistingNegative[], positives: PositiveKeyword[]): ExistingConflict[] {
  const out: ExistingConflict[] = [];
  for (const e of existing) {
    for (const keyword of positives) {
      if (!GUARDED_STATUSES.has(keyword.status)) continue;
      if (existingAppliesToKeyword(e, keyword) && negativeBlocksText(e, keyword.text)) out.push({ existing: e, keyword });
    }
  }
  return out;
}

/** One warning per added negative an existing negative already covers, naming the first that does. */
function alreadyCoveredFindings(negatives: NegativeInput[], existing: ExistingNegative[], target: NegativeTarget | undefined): string[] {
  if (!target) return [];
  const out: string[] = [];
  for (const n of negatives) {
    const by = existing.find((e) => existingCoversTarget(e, target) && negativeCovers(e, n));
    if (by) {
      out.push(
        `negative "${n.text}" [${n.match_type}] is already covered by existing negative "${by.text}" [${by.match_type}] ` +
          `in ${by.source}: adding it changes nothing`
      );
    }
  }
  return out;
}

/** Existing conflicts listed in a verdict; the rest are counted. */
export const EXISTING_CONFLICTS_LISTED = 10;

function existingConflictFinding({ existing: e, keyword: k }: ExistingConflict): string {
  return (
    `existing negative "${e.text}" [${e.match_type}] in ${e.source} already blocks ${k.status} keyword "${k.text}" ` +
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
  /** The list is attached at the account level, so it applies to every campaign. */
  account_level: boolean;
  campaigns_attached: number;
  enabled_campaigns: number;
  paused_campaigns: number;
  campaigns: Array<{ name: string; id: string; status: string }>;
  summary: string;
}

/** How far a shared negative list reaches: the campaigns it is attached to, by status, or the whole account. */
export function sharedSetBlastRadius(rows: AttachedCampaign[], opts: { accountLevel?: boolean } = {}): BlastRadius {
  const accountLevel = opts.accountLevel === true;
  const campaigns = rows.map((r) => ({ name: r.campaign_name, id: r.campaign_id, status: r.campaign_status }));
  const enabled = campaigns.filter((c) => c.status === "ENABLED").length;
  const paused = campaigns.filter((c) => c.status === "PAUSED").length;
  const n = campaigns.length;
  const summary = accountLevel
    ? "This list is attached at the account level: it applies to every campaign in the account" +
      (n > 0 ? `, and is also attached directly to ${n} campaign${n === 1 ? "" : "s"} (${enabled} enabled, ${paused} paused).` : ".")
    : n === 0
      ? "This list is not attached to any campaign: the negatives block nothing until it is linked."
      : `This list applies to ${n} campaign${n === 1 ? "" : "s"} (${enabled} enabled, ${paused} paused).`;
  return { account_level: accountLevel, campaigns_attached: n, enabled_campaigns: enabled, paused_campaigns: paused, campaigns, summary };
}

export interface NegativeGuardInput {
  tool: string;
  entity: string;
  negatives: NegativeInput[];
  positives: PositiveKeyword[];
  /** Negatives already in place in or above the target scope. */
  existing?: ExistingNegative[];
  /** Where the add applies; needed to judge whether an existing negative already covers it. */
  target?: NegativeTarget;
  confirmOverride?: boolean;
  reason?: string;
}

export interface NegativeGuardVerdict {
  checked_keywords: number;
  conflicts: NegativeConflict[];
  findings: string[];
  warnings: string[];
  existing_negatives_checked: number;
  /** Added negatives an existing negative already covers (also in warnings). */
  already_covered: string[];
  /** Existing negatives that already block a live keyword in scope: the first EXISTING_CONFLICTS_LISTED (also in warnings). */
  existing_conflicts: string[];
  existing_conflicts_total: number;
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
  const existing = input.existing ?? [];
  const already_covered = alreadyCoveredFindings(input.negatives, existing, input.target);
  const allExisting = existingNegativeConflicts(existing, input.positives);
  const existing_conflicts = allExisting.slice(0, EXISTING_CONFLICTS_LISTED).map(existingConflictFinding);
  const more = allExisting.length - existing_conflicts.length;
  return {
    checked_keywords: input.positives.filter((k) => GUARDED_STATUSES.has(k.status)).length,
    conflicts,
    findings,
    warnings: [
      ...oneWordBroadWarnings(input.negatives),
      ...already_covered,
      ...existing_conflicts,
      ...(more > 0 ? [`${more} more keyword(s) already blocked by existing negatives are not listed.`] : []),
    ],
    existing_negatives_checked: existing.length,
    already_covered,
    existing_conflicts,
    existing_conflicts_total: allExisting.length,
    override: verdict.override,
  };
}
