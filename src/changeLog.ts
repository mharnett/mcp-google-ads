// Before-value change log for google_ads_revert_change.
//
// The write tools that change a budget amount or a status append one JSONL
// line per changed entity: what it was before the write and what the write
// set it to. google_ads_revert_change reads a line back and restores the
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
import { assertExpectedOld, type ExpectedOldKind } from "./writeGuards.js";

export type ChangeKind = "budget" | "status";
export type StatusEntityType = "campaign" | "ad_group" | "ad";

export interface ChangeRecord {
  change_id: string;
  timestamp: string;
  /** Digits only. */
  customer_id: string;
  /** The tool whose write this records. */
  tool: string;
  kind: ChangeKind;
  entity_type: "campaign_budget" | StatusEntityType;
  /** The resource the write changed (a budget, campaign, ad group or ad_group_ad). */
  resource_name: string;
  /** Human-readable target, e.g. `campaign "Brand" (id 1)`. */
  entity: string;
  /** For a budget: the campaign the change was made through (the label target). */
  campaign_id?: string;
  campaign_name?: string;
  field: "daily_budget" | "status";
  /** Budget in dollars; status as its enum name. */
  before: number | string;
  after: number | string;
  /** On a revert's own record: the change_id it reverted. */
  reverts?: string;
}

export type NewChange = Omit<ChangeRecord, "change_id" | "timestamp">;

export interface ChangeLogResult {
  recorded: boolean;
  log_path: string | null;
  change_ids: string[];
  error?: string;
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
      if (r && typeof r.change_id === "string" && (r.kind === "budget" || r.kind === "status")) out.push(r);
    } catch {
      // skip a torn or hand-edited line
    }
  }
  return out;
}

const COMPARE: Record<ChangeKind, ExpectedOldKind> = { budget: "money", status: "exact" };

/**
 * Check a recorded change can be reverted against the live value. Throws
 * ExpectedOldMismatch when the live value is no longer the change's
 * after-value, and RevertRefused when the before-value is not one a write
 * may restore.
 */
export function planRevert(change: ChangeRecord, live: unknown): { restore_to: number | string; live: unknown } {
  assertExpectedOld("google_ads_revert_change", change.entity, [
    { field: change.field, expected: change.after, current: live, kind: COMPARE[change.kind] },
  ]);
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
  return { restore_to: change.before, live };
}
