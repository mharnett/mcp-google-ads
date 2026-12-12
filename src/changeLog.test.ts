/**
 * Before-value change log and revert planning (changeLog.ts).
 *
 * The write tools record each changed value's before and after into a local
 * JSONL file; google_ads_revert_change restores the before-value only while
 * the live value is still the after-value (the expected_old compare).
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  RevertRefused,
  planRevert,
  readChanges,
  recordChanges,
  resolveChangeLogPath,
  type ChangeRecord,
} from "./changeLog.js";
import { configDir } from "./platform.js";
import { ExpectedOldMismatch } from "./writeGuards.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gads-changelog-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const BUDGET: Omit<ChangeRecord, "change_id" | "timestamp"> = {
  customer_id: "1234567890",
  tool: "google_ads_update_campaign_budget",
  kind: "budget",
  entity_type: "campaign_budget",
  resource_name: "customers/1234567890/campaignBudgets/777",
  entity: 'campaign "Brand Search" (id 111)',
  campaign_id: "111",
  field: "daily_budget",
  before: 100,
  after: 110,
};

const STATUS: Omit<ChangeRecord, "change_id" | "timestamp"> = {
  customer_id: "1234567890",
  tool: "google_ads_pause_items",
  kind: "status",
  entity_type: "campaign",
  resource_name: "customers/1234567890/campaigns/111",
  entity: 'campaign "Brand Search" (id 111)',
  field: "status",
  before: "ENABLED",
  after: "PAUSED",
};

function rec(base: Omit<ChangeRecord, "change_id" | "timestamp">): ChangeRecord {
  return { ...base, change_id: "chg_test", timestamp: "2026-12-11T00:00:00.000Z" };
}

describe("resolveChangeLogPath", () => {
  it("uses GOOGLE_ADS_MCP_CHANGE_LOG when set", () => {
    expect(resolveChangeLogPath({ GOOGLE_ADS_MCP_CHANGE_LOG: "/x/changes.jsonl" })).toBe("/x/changes.jsonl");
  });

  it("'off' disables the log", () => {
    expect(resolveChangeLogPath({ GOOGLE_ADS_MCP_CHANGE_LOG: "off" })).toBeNull();
  });

  it("is disabled under a test runner unless a path is given, so tests never write the user's config dir", () => {
    expect(resolveChangeLogPath({ VITEST: "true" })).toBeNull();
  });

  it("defaults to changes.jsonl in the server's config dir", () => {
    expect(resolveChangeLogPath({})).toBe(join(configDir, "changes.jsonl"));
  });
});

describe("recordChanges / readChanges", () => {
  it("appends one line per change with an id and timestamp, and reads them back", async () => {
    const logPath = join(dir, "nested", "changes.jsonl");
    const res = await recordChanges([BUDGET, STATUS], { logPath, now: new Date("2026-12-11T12:00:00Z") });
    expect(res.recorded).toBe(true);
    expect(res.change_ids).toHaveLength(2);
    expect(new Set(res.change_ids).size).toBe(2);
    const back = await readChanges(logPath);
    expect(back).toHaveLength(2);
    expect(back[0]).toEqual({ ...BUDGET, change_id: res.change_ids[0], timestamp: "2026-12-11T12:00:00.000Z" });
    expect(back[1].before).toBe("ENABLED");
  });

  it("appends, never overwrites", async () => {
    const logPath = join(dir, "changes.jsonl");
    await recordChanges([BUDGET], { logPath });
    await recordChanges([STATUS], { logPath });
    expect((await readChanges(logPath)).map((c) => c.kind)).toEqual(["budget", "status"]);
  });

  it("records nothing and reports it when the log is disabled", async () => {
    const res = await recordChanges([BUDGET], { logPath: null });
    expect(res).toEqual({ recorded: false, log_path: null, change_ids: [] });
  });

  it("never throws: an unwritable path comes back as an error", async () => {
    const blocker = join(dir, "file");
    writeFileSync(blocker, "x");
    const res = await recordChanges([BUDGET], { logPath: join(blocker, "changes.jsonl") });
    expect(res.recorded).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it("reads a missing file as empty and skips malformed lines", async () => {
    expect(await readChanges(join(dir, "none.jsonl"))).toEqual([]);
    const logPath = join(dir, "changes.jsonl");
    await recordChanges([BUDGET], { logPath });
    writeFileSync(logPath, readFileSync(logPath, "utf8") + "not json\n{\"no\":\"id\"}\n");
    expect(await readChanges(logPath)).toHaveLength(1);
  });
});

describe("planRevert", () => {
  it("plans the restore when the live value is still the after-value", () => {
    expect(planRevert(rec(BUDGET), 110)).toEqual({ restore_to: 100, live: 110 });
    expect(planRevert(rec(STATUS), "PAUSED")).toEqual({ restore_to: "ENABLED", live: "PAUSED" });
  });

  it("compares money at cent precision", () => {
    expect(planRevert(rec(BUDGET), 110.004).restore_to).toBe(100);
  });

  it("refuses when the live budget moved since the change", () => {
    let err: any;
    try {
      planRevert(rec(BUDGET), 125);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ExpectedOldMismatch);
    expect(err.current).toEqual({ daily_budget: 125 });
    expect(err.expected).toEqual({ daily_budget: 110 });
  });

  it("refuses when the live status moved since the change", () => {
    expect(() => planRevert(rec(STATUS), "ENABLED")).toThrow(ExpectedOldMismatch);
  });

  it("refuses to restore a status other than ENABLED or PAUSED", () => {
    expect(() => planRevert(rec({ ...STATUS, before: "REMOVED" }), "PAUSED")).toThrow(RevertRefused);
  });

  it("refuses to restore a budget that is not a positive amount", () => {
    expect(() => planRevert(rec({ ...BUDGET, before: 0 }), 110)).toThrow(RevertRefused);
  });
});
