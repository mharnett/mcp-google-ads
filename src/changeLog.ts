// Before-value change log for google_ads_revert_change.
//
// The write tools that change a budget amount, a status, a campaign's tCPA /
// tROAS target, a final URL list or a campaign's budget (the new-budget swap)
// append one JSONL line per changed entity: what it was before the write and
// what the write set it to. google_ads_revert_change reads a line back and restores the
// before-value, but only while the live value is still the after-value, the
// same compare expected_old makes. If anyone edited the entity since, the
// revert refuses and makes no write.
//
// Recording never fails a write: the change is already made by the time it
// runs, so errors come back in the result, never as a throw.
//
// Config:
//   GOOGLE_ADS_MCP_CHANGE_LOG  JSONL path, or "off" (default: <configDir>/changes.jsonl)
//
// Local only: nothing here touches the network.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { configDir } from "./platform.js";
import { DEFAULT_MAGNITUDE_CEILING_PCT, computeMagnitudeDeltaPct, exceedsMagnitudeCeiling } from "./biddingUpdate.js";
import { MagnitudeCeilingBlocked, assertExpectedOld, type ExpectedOldField, type ExpectedOldKind } from "./writeGuards.js";

export type ChangeKind = "budget" | "status" | "bid" | "final_urls" | "budget_swap";
export type StatusEntityType = "campaign" | "ad_group" | "ad";
export type ChangeField = "daily_budget" | "status" | "target_cpa" | "target_roas" | "final_urls" | "campaign_budget";
export type ChangeValue = number | string | string[] | null;

const KINDS: ReadonlySet<string> = new Set<ChangeKind>(["budget", "status", "bid", "final_urls", "budget_swap"]);

/** Strategies whose target can be absent (restored with the zero sentinel); the others require one. */
export const OPTIONAL_TARGET_STRATEGIES: ReadonlySet<string> = new Set(["MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE"]);

export interface ChangeRecord {
  change_id: string;
  timestamp: string;
  /** Digits only. */
  customer_id: string;
  /** The tool whose write this records. */
  tool: string;
  kind: ChangeKind;
  entity_type: "campaign_budget" | StatusEntityType | "asset";
  /**
   * The resource the write changed (a budget, campaign, ad group, ad_group_ad
   * or asset). For an ad's final URLs it is the ad_group_ad (the label
   * target); the write itself goes to the shared Ad through AdService.
   */
  resource_name: string;
  /** Human-readable target, e.g. `campaign "Brand" (id 1)`. */
  entity: string;
  /** For a budget: the campaign the change was made through (the label target). */
  campaign_id?: string;
  campaign_name?: string;
  field: ChangeField;
  /**
   * Budget and tCPA in dollars; tROAS as a decimal (null = no target); status
   * as its enum name; final URLs as the list; a budget swap as the
   * campaignBudgets resource name.
   */
  before: ChangeValue;
  after: ChangeValue;
  /** Bid records: the bidding strategy, unchanged by the write; a revert requires it still holds. */
  strategy?: string;
  /** On a revert's own record: the change_id it reverted. */
  reverts?: string;
}

export type NewChange = Omit<ChangeRecord, "change_id" | "timestamp">;

export interface ChangeLogResult {
  recorded: boolean;
  log_path: string | null;
  change_ids: string[];
  error?: string;
  /** Why a write that ran recorded nothing on purpose (e.g. a strategy change). */
  note?: string;
}

export const RESTORABLE_STATUSES = ["ENABLED", "PAUSED"] as const;

export class RevertRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevertRefused";
  }
}

/** Where the change log lives; null means recording is off. */
export function resolveChangeLogPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.GOOGLE_ADS_MCP_CHANGE_LOG;
  if (configured !== undefined && configured !== "") {
    return configured.trim().toLowerCase() === "off" ? null : configured;
  }
  // A test run never writes the user's real config dir; tests pass a path.
  if (env.VITEST) return null;
  return path.join(configDir, "changes.jsonl");
}

export async function recordChanges(
  changes: NewChange[],
  opts: { logPath: string | null; now?: Date }
): Promise<ChangeLogResult> {
  const { logPath } = opts;
  if (!logPath) return { recorded: false, log_path: null, change_ids: [] };
  if (changes.length === 0) return { recorded: true, log_path: logPath, change_ids: [] };
  const timestamp = (opts.now ?? new Date()).toISOString();
  const records: ChangeRecord[] = changes.map((c) => ({ ...c, change_id: `chg_${randomUUID()}`, timestamp }));
  try {
    await mkdir(path.dirname(logPath), { recursive: true });
    await appendFile(logPath, records.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    return { recorded: true, log_path: logPath, change_ids: records.map((r) => r.change_id) };
  } catch (e: any) {
    return { recorded: false, log_path: logPath, change_ids: [], error: String(e?.message ?? e) };
  }
}

/** Every well-formed record in the log, oldest first. A missing file is an empty log. */
export async function readChanges(logPath: string): Promise<ChangeRecord[]> {
  let text: string;
  try {
    text = await readFile(logPath, "utf8");
  } catch (e: any) {
    if (e?.code === "ENOENT") return [];
    throw e;
  }
  const out: ChangeRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r.change_id === "string" && KINDS.has(r.kind)) out.push(r);
    } catch {
      // skip a torn or hand-edited line
    }
  }
  return out;
}

const COMPARE: Record<ChangeField, ExpectedOldKind> = {
  daily_budget: "money",
  status: "exact",
  target_cpa: "money",
  target_roas: "number",
  final_urls: "set",
  campaign_budget: "exact",
};

const BUDGET_RN = /^customers\/\d+\/campaignBudgets\/\d+$/;

/**
 * Check a recorded change can be reverted against the live value. Throws
 * ExpectedOldMismatch when the live value is no longer the change's
 * after-value (for a bid, also when the live bidding strategy is no longer
 * the recorded one), and RevertRefused when the before-value is not one a
 * write may restore.
 */
export function planRevert(
  change: ChangeRecord,
  live: unknown,
  liveContext: { strategy?: string } = {}
): { restore_to: ChangeValue; live: unknown } {
  const fields: ExpectedOldField[] = [];
  if (change.kind === "bid") {
    fields.push({ field: "strategy", expected: change.strategy ?? "", current: liveContext.strategy, kind: "exact" });
  }
  // A missing target compares as null, never as a stale "after".
  fields.push({ field: change.field, expected: change.after, current: live, kind: COMPARE[change.field] });
  assertExpectedOld("google_ads_revert_change", change.entity, fields);
  if (change.kind === "status" && !(RESTORABLE_STATUSES as readonly string[]).includes(String(change.before))) {
    throw new RevertRefused(
      `${change.entity}: the recorded status before the change was ${change.before}; only ENABLED or PAUSED can be restored. No write was made.`
    );
  }
  if (change.kind === "budget" && !(Number(change.before) > 0)) {
    throw new RevertRefused(
      `${change.entity}: the recorded budget before the change (${change.before}) is not a positive amount. No write was made.`
    );
  }
  if (change.kind === "bid") {
    const b = change.before;
    if (b === null) {
      if (!OPTIONAL_TARGET_STRATEGIES.has(String(change.strategy))) {
        throw new RevertRefused(
          `${change.entity}: the recorded ${change.field} before the change was none, and ${change.strategy} requires a target. No write was made.`
        );
      }
    } else if (!(typeof b === "number" && b > 0)) {
      throw new RevertRefused(`${change.entity}: the recorded ${change.field} before the change (${b}) is not a positive amount. No write was made.`);
    }
  }
  if (change.kind === "final_urls") {
    const b = change.before;
    if (!Array.isArray(b) || b.length === 0 || !b.every((u) => typeof u === "string" && u.length > 0)) {
      throw new RevertRefused(
        `${change.entity}: the recorded final URLs before the change (${JSON.stringify(b)}) are empty; restoring them would clear the URLs. No write was made.`
      );
    }
  }
  if (change.kind === "budget_swap" && !(typeof change.before === "string" && BUDGET_RN.test(change.before))) {
    throw new RevertRefused(`${change.entity}: the recorded budget before the change (${JSON.stringify(change.before)}) is not a budget resource name. No write was made.`);
  }
  return { restore_to: change.before, live };
}

/**
 * The bidding tool's ceiling, applied to a bid restore: a move of more than
 * ±20% from the live target, or a restore to "no target" (a loosening change
 * with no percentage to measure), needs confirm_large_change and a reason.
 * Throws MagnitudeCeilingBlocked otherwise.
 */
export function evaluateBidRestore(input: {
  entity: string;
  field: string;
  live: number | null;
  restoreTo: number | null;
  confirmLargeChange?: boolean;
  reason?: string;
}): { deltaPct: number | null; loosening: boolean; override: boolean } {
  const deltaPct = computeMagnitudeDeltaPct(input.live, input.restoreTo);
  const loosening = typeof input.live === "number" && input.live > 0 && !(typeof input.restoreTo === "number" && input.restoreTo > 0);
  const over = loosening || exceedsMagnitudeCeiling(input.live, input.restoreTo);
  if (!over) return { deltaPct, loosening, override: false };
  const hasReason = typeof input.reason === "string" && input.reason.trim().length > 0;
  if (input.confirmLargeChange === true && hasReason) return { deltaPct, loosening, override: true };
  const what = loosening
    ? `Restoring ${input.field} on ${input.entity} removes the live target (${input.live}); that is a loosening change with no percentage to measure.`
    : `Restoring ${input.field} on ${input.entity} from ${input.live} to ${input.restoreTo} is ${Math.round(deltaPct!)}%, past the ±${DEFAULT_MAGNITUDE_CEILING_PCT}% ceiling.`;
  const fix =
    input.confirmLargeChange === true
      ? " confirm_large_change was passed without a reason: add a non-empty reason string to proceed."
      : " Pass confirm_large_change: true and a non-empty reason to proceed.";
  throw new MagnitudeCeilingBlocked(what + fix);
}
