/**
 * Before-value capture in the write path, and google_ads_revert_change.
 *
 * Drives the REAL GoogleAdsManager methods against an in-memory fake account:
 * query() answers from the fake's state and every update applies to it (unless
 * validate_only), so a write, its capture and its revert are checked end to
 * end. No network: getCustomer is replaced and labels are recorded, not sent.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GoogleAdsManager, buildToolList } from "./index.js";
import { readChanges } from "./changeLog.js";
import { tools } from "./tools.js";
import { assertWriteAllowed, WRITE_TOOLS } from "./writeGate.js";
import { ExpectedOldMismatch, MagnitudeCeilingBlocked, WRITE_TOOL_GUARDS } from "./writeGuards.js";

const CID = "1234567890";
const STATUS = { 2: "ENABLED", 3: "PAUSED", 4: "REMOVED" } as Record<number, string>;
const CODE = { ENABLED: 2, PAUSED: 3, REMOVED: 4 } as Record<string, number>;

function makeAccount() {
  const state = {
    campaigns: { "111": { name: "Brand Search", status: 2, budget: "777" } } as Record<string, any>,
    budgets: { "777": 100_000_000 } as Record<string, number>,
    adGroups: { "222": { name: "Core Terms", status: 2 } } as Record<string, any>,
    ads: { "222~333": { status: 2 } } as Record<string, any>,
  };
  const writes: Array<{ via: string; ops: any[]; opts?: any }> = [];
  const ids = (gaql: string, field: string) => {
    const m = gaql.match(new RegExp(`${field.replace(/\./g, "\\.")}\\s*(?:=|IN)\\s*\\(?([\\d,\\s]+)\\)?`, "i"));
    return (m?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  };
  const tail = (rn: string) => rn.split("/").pop()!;
  const customer: any = {
    query: async (gaql: string) => {
      const from = gaql.match(/FROM\s+(\w+)/i)?.[1];
      if (from === "campaign") {
        return ids(gaql, "campaign.id")
          .filter((id) => state.campaigns[id])
          .map((id) => ({
            campaign: { id: Number(id), name: state.campaigns[id].name, status: state.campaigns[id].status },
            campaign_budget: { id: Number(state.campaigns[id].budget), amount_micros: state.budgets[state.campaigns[id].budget] },
          }));
      }
      if (from === "campaign_budget") {
        return ids(gaql, "campaign_budget.id").map((id) => ({ campaign_budget: { id: Number(id), amount_micros: state.budgets[id] } }));
      }
      if (from === "ad_group") {
        return ids(gaql, "ad_group.id")
          .filter((id) => state.adGroups[id])
          .map((id) => ({ ad_group: { id: Number(id), name: state.adGroups[id].name, status: state.adGroups[id].status } }));
      }
      if (from === "ad_group_ad") {
        const adIds = new Set(ids(gaql, "ad_group_ad.ad.id"));
        return Object.entries(state.ads)
          .filter(([key]) => adIds.has(key.split("~")[1]))
          .map(([key, v]) => ({
            ad_group: { id: Number(key.split("~")[0]), name: state.adGroups[key.split("~")[0]]?.name },
            ad_group_ad: { resource_name: `customers/${CID}/adGroupAds/${key}`, ad: { id: Number(key.split("~")[1]) }, status: v.status },
          }));
      }
      return [];
    },
    campaigns: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "campaigns.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.campaigns[tail(o.resource_name)].status = o.status;
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    campaignBudgets: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "campaignBudgets.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.budgets[tail(o.resource_name)] = o.amount_micros;
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    adGroups: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "adGroups.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.adGroups[tail(o.resource_name)].status = o.status;
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    adGroupAds: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "adGroupAds.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.ads[tail(o.resource_name)].status = o.status;
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    mutateResources: async (ops: any[]) => {
      writes.push({ via: "mutateResources", ops });
      return { mutate_operation_responses: [] };
    },
  };
  return { customer, state, writes };
}

let dir: string;
let logPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gads-revert-"));
  logPath = join(dir, "changes.jsonl");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeManager(customer: any) {
  const labels: Array<{ rns: string[]; type: string }> = [];
  const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
  (mgr as any).config = { defaults: {} };
  (mgr as any).getCustomer = () => customer;
  (mgr as any).autoLabelCreated = async (_c: string, rns: string[], type: string) => {
    labels.push({ rns, type });
    return "claude-12-11-26";
  };
  (mgr as any).applyCustomLabels = async () => {};
  (mgr as any).changeLogPath = logPath;
  return { mgr, labels };
}

const NO_OVERRIDE_LOG = { overrideLog: { logPath: null, webhookUrl: null } };

describe("before-value capture", () => {
  it("records a budget's before and after on an in-place update", async () => {
    const { customer } = makeAccount();
    const { mgr } = makeManager(customer);
    const r: any = await mgr.updateCampaignBudget(CID, "111", 110, false, NO_OVERRIDE_LOG);
    const log = await readChanges(logPath);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      customer_id: CID,
      tool: "google_ads_update_campaign_budget",
      kind: "budget",
      resource_name: `customers/${CID}/campaignBudgets/777`,
      campaign_id: "111",
      field: "daily_budget",
      before: 100,
      after: 110,
    });
    expect(r.change_log.change_ids).toEqual([log[0].change_id]);
  });

  it("records each paused campaign's prior status, and skips one already paused", async () => {
    const { customer, state } = makeAccount();
    state.campaigns["112"] = { name: "Generic", status: 3, budget: "777" };
    const { mgr } = makeManager(customer);
    const r: any = await mgr.pauseCampaigns(CID, ["111", "112"]);
    const log = await readChanges(logPath);
    expect(log.map((c) => [c.resource_name, c.before, c.after])).toEqual([
      [`customers/${CID}/campaigns/111`, "ENABLED", "PAUSED"],
    ]);
    expect(log[0].entity).toBe('campaign "Brand Search" (id 111)');
    expect(r.change_log.change_ids).toEqual([log[0].change_id]);
  });

  it("records ad group and ad status changes", async () => {
    const { customer } = makeAccount();
    const { mgr } = makeManager(customer);
    await mgr.pauseAdGroups(CID, ["222"]);
    await mgr.pauseAds(CID, [`customers/${CID}/adGroupAds/222~333`]);
    const log = await readChanges(logPath);
    expect(log.map((c) => [c.entity_type, c.before, c.after])).toEqual([
      ["ad_group", "ENABLED", "PAUSED"],
      ["ad", "ENABLED", "PAUSED"],
    ]);
  });

  it("a failed before-read never blocks the write", async () => {
    const { customer, writes } = makeAccount();
    customer.query = async () => {
      throw new Error("read failed");
    };
    const { mgr } = makeManager(customer);
    const r: any = await mgr.pauseCampaigns(CID, ["111"]);
    expect(writes).toHaveLength(1);
    expect(r.change_log.recorded).toBe(false);
    expect(await readChanges(logPath)).toEqual([]);
  });
});

describe("revertChange", () => {
  async function budgetChange() {
    const acct = makeAccount();
    const m = makeManager(acct.customer);
    await m.mgr.updateCampaignBudget(CID, "111", 110, false, NO_OVERRIDE_LOG);
    const [change] = await readChanges(logPath);
    acct.writes.length = 0;
    m.labels.length = 0;
    return { ...acct, ...m, change };
  }

  it("is a dry run by default: reports the plan and writes nothing", async () => {
    const { mgr, writes, state, change } = await budgetChange();
    const r: any = await mgr.revertChange(CID, change.change_id, {});
    expect(r.dry_run).toBe(true);
    expect(r).toMatchObject({ live: 110, restore_to: 100 });
    expect(writes).toHaveLength(0);
    expect(state.budgets["777"]).toBe(110_000_000);
  });

  it("validate_only sends the restore with validate_only and changes nothing", async () => {
    const { mgr, writes, state, change } = await budgetChange();
    const r: any = await mgr.revertChange(CID, change.change_id, { validate_only: true });
    expect(r.validate_only).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0].opts?.validate_only).toBe(true);
    expect(state.budgets["777"]).toBe(110_000_000);
  });

  it("restores the budget, labels the campaign and records the revert as its own change", async () => {
    const { mgr, writes, state, labels, change } = await budgetChange();
    const r: any = await mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG });
    expect(state.budgets["777"]).toBe(100_000_000);
    expect(writes.map((w) => w.via)).toEqual(["campaignBudgets.update"]);
    expect(labels).toEqual([{ rns: [`customers/${CID}/campaigns/111`], type: "campaign" }]);
    expect(r.audit_label).toBe("claude-12-11-26");
    const log = await readChanges(logPath);
    expect(log).toHaveLength(2);
    expect(log[1]).toMatchObject({ tool: "google_ads_revert_change", before: 110, after: 100, reverts: change.change_id });
  });

  it("refuses, with no write, when the live value moved since the change", async () => {
    const { mgr, writes, state, change } = await budgetChange();
    state.budgets["777"] = 125_000_000; // someone edited it after us
    let err: any;
    try {
      await mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ExpectedOldMismatch);
    expect(err.current).toEqual({ daily_budget: 125 });
    expect(writes).toHaveLength(0);
    expect(state.budgets["777"]).toBe(125_000_000);
  });

  it("a restore past the budget ceiling needs confirm_large_change and a reason", async () => {
    const { customer, state, writes } = makeAccount();
    const { mgr } = makeManager(customer);
    await mgr.updateCampaignBudget(CID, "111", 200, false, {
      confirm_large_change: true,
      reason: "launch",
      ...NO_OVERRIDE_LOG,
    });
    const [change] = await readChanges(logPath);
    writes.length = 0;
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG })).rejects.toBeInstanceOf(
      MagnitudeCeilingBlocked
    );
    expect(writes).toHaveLength(0);
    await mgr.revertChange(CID, change.change_id, {
      dry_run: false,
      confirm_large_change: true,
      reason: "launch over",
      ...NO_OVERRIDE_LOG,
    });
    expect(state.budgets["777"]).toBe(100_000_000);
  });

  it("restores a paused campaign to ENABLED", async () => {
    const { customer, state } = makeAccount();
    const { mgr, labels } = makeManager(customer);
    await mgr.pauseCampaigns(CID, ["111"]);
    const [change] = await readChanges(logPath);
    labels.length = 0;
    await mgr.revertChange(CID, change.change_id, { dry_run: false });
    expect(STATUS[state.campaigns["111"].status]).toBe("ENABLED");
    expect(labels).toEqual([{ rns: [`customers/${CID}/campaigns/111`], type: "campaign" }]);
  });

  it("restores an ad's status", async () => {
    const { customer, state } = makeAccount();
    const { mgr } = makeManager(customer);
    await mgr.pauseAds(CID, [`customers/${CID}/adGroupAds/222~333`]);
    const [change] = await readChanges(logPath);
    await mgr.revertChange(CID, change.change_id, { dry_run: false });
    expect(state.ads["222~333"].status).toBe(CODE.ENABLED);
  });

  it("refuses a status revert when someone re-enabled it since", async () => {
    const { customer, state, writes } = makeAccount();
    const { mgr } = makeManager(customer);
    await mgr.pauseAdGroups(CID, ["222"]);
    const [change] = await readChanges(logPath);
    state.adGroups["222"].status = CODE.ENABLED;
    writes.length = 0;
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toBeInstanceOf(ExpectedOldMismatch);
    expect(writes).toHaveLength(0);
  });

  it("refuses an unknown change id and a change from another account", async () => {
    const { mgr, change } = await budgetChange();
    await expect(mgr.revertChange(CID, "chg_missing", {})).rejects.toThrow(/No recorded change/);
    await expect(mgr.revertChange("9999999999", change.change_id, {})).rejects.toThrow(/another account/);
  });

  it("lists this account's recorded changes, newest first", async () => {
    const { customer } = makeAccount();
    const { mgr } = makeManager(customer);
    await mgr.updateCampaignBudget(CID, "111", 110, false, NO_OVERRIDE_LOG);
    await mgr.pauseCampaigns(CID, ["111"]);
    const r: any = await mgr.listRecordedChanges(CID, 10);
    expect(r.changes.map((c: any) => c.kind)).toEqual(["status", "budget"]);
    expect((await mgr.listRecordedChanges("9999999999", 10)).changes).toEqual([]);
  });
});

describe("google_ads_revert_change registration", () => {
  it("is a write tool: a read-mode server does not list it and refuses the call", () => {
    expect(WRITE_TOOLS.has("google_ads_revert_change")).toBe(true);
    expect(buildToolList({}).map((t) => t.name)).not.toContain("google_ads_revert_change");
    expect(() => assertWriteAllowed("google_ads_revert_change", {})).toThrow(/write operation/);
  });

  it("is listed in write mode, dry-run by default, with a budget ceiling declared", () => {
    expect(buildToolList({ GOOGLE_ADS_MCP_WRITE: "true" }).map((t) => t.name)).toContain("google_ads_revert_change");
    const tool = tools.find((t) => t.name === "google_ads_revert_change")!;
    const props = (tool.inputSchema as any).properties;
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining(["customer_id", "change_id", "confirm", "validate_only", "confirm_large_change", "reason"])
    );
    expect(tool.description).toMatch(/DRY-RUN BY DEFAULT/);
    expect(WRITE_TOOL_GUARDS.google_ads_revert_change?.ceiling).toBeTruthy();
  });
});
