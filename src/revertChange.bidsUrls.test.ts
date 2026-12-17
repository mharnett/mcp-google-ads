/**
 * Before-value capture and google_ads_revert_change for campaign bid targets
 * (tCPA / tROAS), final URLs (assets and ads) and the new-budget swap.
 *
 * Drives the REAL GoogleAdsManager methods against an in-memory fake account:
 * query() answers from the fake's state and every update applies to it (unless
 * validate_only), so a write, its capture and its revert are checked end to
 * end. No network: getCustomer is replaced, labels are recorded, not sent, the
 * manager has no client config (write-guard policy resolves to default-off),
 * the override log is disabled and the change log is a temp file.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GoogleAdsManager } from "./index.js";
import { RevertRefused, planRevert, readChanges, type ChangeRecord } from "./changeLog.js";
import { tools } from "./tools.js";
import { ExpectedOldMismatch, MagnitudeCeilingBlocked } from "./writeGuards.js";

const CID = "1234567890";
const MAX_CONV = 10;
const MAX_CONV_VALUE = 11;
const TARGET_ROAS = 8;
const MANUAL_CPC = 3;
const RN_BUDGET = (id: string) => `customers/${CID}/campaignBudgets/${id}`;

function makeAccount() {
  const state = {
    campaigns: {
      "111": { name: "Brand Search", status: 2, budget: "777", type: MAX_CONV, tcpa: 50_000_000 as number | undefined, troas: undefined as number | undefined, portfolio: undefined as string | undefined },
      "120": { name: "Shop Value", status: 2, budget: "780", type: TARGET_ROAS, tcpa: undefined, troas: 3.0, portfolio: undefined },
    } as Record<string, any>,
    budgets: {
      "777": { amount: 100_000_000, status: 2, shared: false },
      "780": { amount: 50_000_000, status: 2, shared: false },
    } as Record<string, { amount: number; status: number; shared: boolean }>,
    assets: {
      "900": { name: "", link_text: "Pricing", final_urls: ["https://ex.com/pricing"] },
      "901": { name: "", link_text: "Demo", final_urls: ["https://ex.com/demo"] },
    } as Record<string, any>,
    adGroups: { "222": { name: "Core Terms" } } as Record<string, any>,
    ads: { "222~333": { status: 2, type: 15, final_urls: ["https://ex.com/a"] } } as Record<string, any>,
  };
  let nextBudget = 800;
  const writes: Array<{ via: string; ops: any[]; opts?: any }> = [];
  const ids = (gaql: string, field: string) => {
    const m = gaql.match(new RegExp(`${field.replace(/\./g, "\\.")}\\s*(?:=|IN)\\s*\\(?([\\d,\\s]+)\\)?`, "i"));
    return (m?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  };
  const tail = (rn: string) => rn.split("/").pop()!;
  const refCount = (budgetId: string) => Object.values(state.campaigns).filter((c: any) => c.budget === budgetId).length;
  const campaignRow = (id: string) => {
    const c = state.campaigns[id];
    const campaign: any = {
      id: Number(id),
      name: c.name,
      status: c.status,
      bidding_strategy_type: c.type,
      advertising_channel_type: 2,
      campaign_budget: RN_BUDGET(c.budget),
    };
    if (c.portfolio) campaign.bidding_strategy = c.portfolio;
    if (c.type === MAX_CONV) campaign.maximize_conversions = { target_cpa_micros: c.tcpa ?? 0 };
    if (c.type === MAX_CONV_VALUE) campaign.maximize_conversion_value = { target_roas: c.troas ?? 0 };
    if (c.type === TARGET_ROAS) campaign.target_roas = { target_roas: c.troas };
    return { campaign, campaign_budget: { id: Number(c.budget), amount_micros: state.budgets[c.budget].amount } };
  };
  const applyCampaign = (o: any) => {
    const c = state.campaigns[tail(o.resource_name)];
    if (o.status !== undefined) c.status = o.status;
    if (o.campaign_budget !== undefined) c.budget = tail(o.campaign_budget);
    if (o.maximize_conversions) {
      c.type = MAX_CONV;
      c.tcpa = o.maximize_conversions.target_cpa_micros || undefined;
    }
    if (o.maximize_conversion_value) {
      c.type = MAX_CONV_VALUE;
      c.troas = o.maximize_conversion_value.target_roas || undefined;
    }
    if (o.target_roas) {
      c.type = TARGET_ROAS;
      c.troas = o.target_roas.target_roas;
    }
    if (o.manual_cpc) {
      c.type = MANUAL_CPC;
      c.tcpa = undefined;
      c.troas = undefined;
    }
  };
  const adRows = (keys: string[]) =>
    keys.map((key) => {
      const [ag, ad] = key.split("~");
      const v = state.ads[key];
      return {
        ad_group: { id: Number(ag), name: state.adGroups[ag]?.name },
        campaign: { name: "Brand Search" },
        ad_group_ad: {
          resource_name: `customers/${CID}/adGroupAds/${key}`,
          ad: { id: Number(ad), type: v.type, final_urls: [...v.final_urls] },
          status: v.status,
        },
      };
    });
  const customer: any = {
    query: async (gaql: string) => {
      const from = gaql.match(/FROM\s+(\w+)/i)?.[1];
      if (from === "campaign") return ids(gaql, "campaign.id").filter((id) => state.campaigns[id]).map(campaignRow);
      if (from === "campaign_budget") {
        return ids(gaql, "campaign_budget.id")
          .filter((id) => state.budgets[id])
          .map((id) => ({
            campaign_budget: {
              id: Number(id),
              amount_micros: state.budgets[id].amount,
              status: state.budgets[id].status,
              explicitly_shared: state.budgets[id].shared,
              reference_count: refCount(id),
            },
          }));
      }
      if (from === "asset") {
        return ids(gaql, "asset.id")
          .filter((id) => state.assets[id])
          .map((id) => ({
            asset: { id: Number(id), name: state.assets[id].name, final_urls: [...state.assets[id].final_urls], sitelink_asset: { link_text: state.assets[id].link_text } },
          }));
      }
      if (from === "ad_group_ad") {
        const adIds = new Set(ids(gaql, "ad_group_ad.ad.id"));
        const byCampaign = ids(gaql, "campaign.id").length > 0;
        return adRows(Object.keys(state.ads).filter((key) => byCampaign || adIds.has(key.split("~")[1])));
      }
      return [];
    },
    campaigns: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "campaigns.update", ops, opts });
        if (!opts?.validate_only) ops.forEach(applyCampaign);
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    campaignBudgets: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "campaignBudgets.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.budgets[tail(o.resource_name)].amount = o.amount_micros;
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    assets: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "assets.update", ops, opts });
        if (!opts?.validate_only) for (const o of ops) state.assets[tail(o.resource_name)].final_urls = [...o.final_urls];
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    ads: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "ads.update", ops, opts });
        if (!opts?.validate_only) {
          for (const o of ops) {
            const adId = tail(o.resource_name);
            for (const key of Object.keys(state.ads)) if (key.split("~")[1] === adId) state.ads[key].final_urls = [...o.final_urls];
          }
        }
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    adGroupAds: {
      update: async (ops: any[], opts?: any) => {
        writes.push({ via: "adGroupAds.update", ops, opts });
        if (!opts?.validate_only) {
          for (const o of ops) {
            const a = state.ads[tail(o.resource_name)];
            if (o.status !== undefined) a.status = o.status;
            if (o.ad?.final_urls) a.final_urls = [...o.ad.final_urls];
          }
        }
        return { results: ops.map((o) => ({ resource_name: o.resource_name })) };
      },
    },
    mutateResources: async (ops: any[]) => {
      writes.push({ via: "mutateResources", ops });
      const newId = String(nextBudget++);
      const created = ops.find((o) => o.entity === "campaign_budget" && o.operation === "create");
      state.budgets[newId] = { amount: created.resource.amount_micros, status: 2, shared: !!created.resource.explicitly_shared };
      for (const o of ops) {
        if (o.entity === "campaign" && o.operation === "update") {
          applyCampaign({ ...o.resource, campaign_budget: o.resource.campaign_budget.replace(/-1$/, newId) });
        }
      }
      return {
        mutate_operation_responses: [
          { campaign_budget_result: { resource_name: RN_BUDGET(newId) } },
          { campaign_result: { resource_name: ops[1]?.resource?.resource_name } },
        ],
      };
    },
  };
  return { customer, state, writes };
}

let dir: string;
let logPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gads-revert-bids-"));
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
    return "claude-12-16-26";
  };
  (mgr as any).applyCustomLabels = async () => {};
  (mgr as any).changeLogPath = logPath;
  return { mgr, labels };
}

const NO_OVERRIDE_LOG = { overrideLog: { logPath: null, webhookUrl: null } };

async function setup() {
  const acct = makeAccount();
  const m = makeManager(acct.customer);
  const reset = () => {
    acct.writes.length = 0;
    m.labels.length = 0;
  };
  return { ...acct, ...m, reset };
}

async function caught(p: Promise<unknown>): Promise<any> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a refusal, but the call succeeded");
}

// ---------------------------------------------------------------------------
// Bid targets
// ---------------------------------------------------------------------------

describe("bid target capture (google_ads_update_campaign_bidding)", () => {
  it("records a tCPA change within the same strategy", async () => {
    const { mgr } = await setup();
    const r: any = await mgr.updateCampaignBidding(CID, "111", { target_cpa_dollars: 55, ...NO_OVERRIDE_LOG });
    const log = await readChanges(logPath);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      tool: "google_ads_update_campaign_bidding",
      kind: "bid",
      entity_type: "campaign",
      resource_name: `customers/${CID}/campaigns/111`,
      entity: 'campaign "Brand Search" (id 111)',
      campaign_id: "111",
      field: "target_cpa",
      strategy: "MAXIMIZE_CONVERSIONS",
      before: 50,
      after: 55,
    });
    expect(r.change_log.change_ids).toEqual([log[0].change_id]);
  });

  it("records a tROAS change", async () => {
    const { mgr } = await setup();
    await mgr.updateCampaignBidding(CID, "120", { target_roas: 3.3, ...NO_OVERRIDE_LOG });
    const [c] = await readChanges(logPath);
    expect(c).toMatchObject({ kind: "bid", field: "target_roas", strategy: "TARGET_ROAS", before: 3, after: 3.3 });
  });

  it("records a target added where there was none as before: null", async () => {
    const { mgr, state } = await setup();
    state.campaigns["111"].tcpa = undefined;
    await mgr.updateCampaignBidding(CID, "111", { target_cpa_dollars: 40, ...NO_OVERRIDE_LOG });
    const [c] = await readChanges(logPath);
    expect(c).toMatchObject({ field: "target_cpa", before: null, after: 40 });
  });

  it("does not record a strategy change, and says so", async () => {
    const { mgr } = await setup();
    const r: any = await mgr.updateCampaignBidding(CID, "120", { strategy: "MAXIMIZE_CONVERSION_VALUE", target_roas: 3.0, confirm_large_change: true, reason: "test", ...NO_OVERRIDE_LOG });
    expect(await readChanges(logPath)).toEqual([]);
    expect(r.change_log.recorded).toBe(false);
    expect(r.change_log.note).toMatch(/strategy changed/i);
  });
});

describe("bid target revert", () => {
  async function tcpaChange(to = 55) {
    const s = await setup();
    await s.mgr.updateCampaignBidding(CID, "111", { target_cpa_dollars: to, confirm_large_change: true, reason: "test", ...NO_OVERRIDE_LOG });
    const [change] = await readChanges(logPath);
    s.reset();
    return { ...s, change };
  }

  it("dry run reports the plan and writes nothing", async () => {
    const { mgr, writes, change } = await tcpaChange();
    const r: any = await mgr.revertChange(CID, change.change_id, {});
    expect(r).toMatchObject({ dry_run: true, field: "target_cpa", live: 55, restore_to: 50 });
    expect(writes).toHaveLength(0);
  });

  it("restores the tCPA on the same strategy, labels the campaign and records the revert", async () => {
    const { mgr, writes, state, labels, change } = await tcpaChange();
    const r: any = await mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG });
    expect(state.campaigns["111"].tcpa).toBe(50_000_000);
    expect(writes.map((w) => w.via)).toEqual(["campaigns.update"]);
    expect(writes[0].ops[0]).toEqual({ resource_name: `customers/${CID}/campaigns/111`, maximize_conversions: { target_cpa_micros: 50_000_000 } });
    expect(labels).toEqual([{ rns: [`customers/${CID}/campaigns/111`], type: "campaign" }]);
    expect(r.reverted).toBe(true);
    const log = await readChanges(logPath);
    expect(log[1]).toMatchObject({ tool: "google_ads_revert_change", kind: "bid", before: 55, after: 50, reverts: change.change_id });
  });

  it("validate_only sends the restore with validate_only and changes nothing", async () => {
    const { mgr, writes, state, change } = await tcpaChange();
    const r: any = await mgr.revertChange(CID, change.change_id, { validate_only: true });
    expect(r.validate_only).toBe(true);
    expect(writes[0].opts?.validate_only).toBe(true);
    expect(state.campaigns["111"].tcpa).toBe(55_000_000);
  });

  it("refuses, with no write, when the target moved since", async () => {
    const { mgr, writes, state, change } = await tcpaChange();
    state.campaigns["111"].tcpa = 58_000_000;
    const err = await caught(mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG }));
    expect(err).toBeInstanceOf(ExpectedOldMismatch);
    expect(err.current).toMatchObject({ target_cpa: 58 });
    expect(writes).toHaveLength(0);
  });

  it("refuses when the bidding strategy changed since, even if the target number matches", async () => {
    const { mgr, writes, state, change } = await tcpaChange();
    state.campaigns["111"].type = 6; // TARGET_CPA
    const err = await caught(mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG }));
    expect(err).toBeInstanceOf(ExpectedOldMismatch);
    expect(err.current).toMatchObject({ strategy: "TARGET_CPA" });
    expect(writes).toHaveLength(0);
  });

  it("refuses when the campaign is on a portfolio strategy now", async () => {
    const { mgr, writes, state, change } = await tcpaChange();
    state.campaigns["111"].portfolio = `customers/${CID}/biddingStrategies/5`;
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toBeInstanceOf(RevertRefused);
    expect(writes).toHaveLength(0);
  });

  it("a restore past the 20% bid ceiling needs confirm_large_change and a reason", async () => {
    const { mgr, writes, state, change } = await tcpaChange(80); // 50 -> 80; undo is 80 -> 50 (-37.5%)
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG })).rejects.toBeInstanceOf(MagnitudeCeilingBlocked);
    expect(writes).toHaveLength(0);
    const r: any = await mgr.revertChange(CID, change.change_id, { dry_run: false, confirm_large_change: true, reason: "undo test", ...NO_OVERRIDE_LOG });
    expect(state.campaigns["111"].tcpa).toBe(50_000_000);
    expect(r.large_change_override).toBe(true);
  });

  it("restoring 'no target' is a loosening change: needs the override, then writes the zero sentinel", async () => {
    const s = await setup();
    s.state.campaigns["111"].tcpa = undefined;
    await s.mgr.updateCampaignBidding(CID, "111", { target_cpa_dollars: 40, ...NO_OVERRIDE_LOG });
    const [change] = await readChanges(logPath);
    s.reset();
    await expect(s.mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG })).rejects.toBeInstanceOf(MagnitudeCeilingBlocked);
    expect(s.writes).toHaveLength(0);
    await s.mgr.revertChange(CID, change.change_id, { dry_run: false, confirm_large_change: true, reason: "undo", ...NO_OVERRIDE_LOG });
    expect(s.writes[0].ops[0]).toMatchObject({ maximize_conversions: { target_cpa_micros: 0 } });
    expect(s.state.campaigns["111"].tcpa).toBeUndefined();
  });

  it("restores a tROAS", async () => {
    const { mgr, state } = await setup();
    await mgr.updateCampaignBidding(CID, "120", { target_roas: 3.3, ...NO_OVERRIDE_LOG });
    const [change] = await readChanges(logPath);
    await mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG });
    expect(state.campaigns["120"].troas).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Final URLs
// ---------------------------------------------------------------------------

describe("final URL capture", () => {
  it("google_ads_update_asset_urls records each changed asset's URLs", async () => {
    const { mgr } = await setup();
    const r: any = await mgr.updateAssetUrls(CID, [
      { asset_id: "900", final_urls: ["https://ex.com/pricing-2"] },
      { asset_id: "901", final_urls: ["https://ex.com/demo"] }, // unchanged
    ]);
    const log = await readChanges(logPath);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      tool: "google_ads_update_asset_urls",
      kind: "final_urls",
      entity_type: "asset",
      resource_name: `customers/${CID}/assets/900`,
      entity: 'sitelink "Pricing" (asset id 900)',
      field: "final_urls",
      before: ["https://ex.com/pricing"],
      after: ["https://ex.com/pricing-2"],
    });
    expect(r.change_log.change_ids).toEqual([log[0].change_id]);
  });

  it("google_ads_update_ad_final_urls records each ad's URLs", async () => {
    const { mgr } = await setup();
    const r: any = await mgr.updateAdFinalUrls(CID, "222", ["333"], "https://ex.com/b", true);
    const [c] = await readChanges(logPath);
    expect(c).toMatchObject({
      tool: "google_ads_update_ad_final_urls",
      kind: "final_urls",
      entity_type: "ad",
      resource_name: `customers/${CID}/adGroupAds/222~333`,
      entity: 'ad (id 333) in ad group "Core Terms" (id 222)',
      before: ["https://ex.com/a"],
      after: ["https://ex.com/b"],
    });
    expect(r.change_log.change_ids).toEqual([c.change_id]);
  });

  it("google_ads_update_campaign_ad_urls records each ad's URLs", async () => {
    const { mgr } = await setup();
    const r: any = await mgr.updateCampaignAdUrls(CID, "111", "https://ex.com/c", true);
    const [c] = await readChanges(logPath);
    expect(c).toMatchObject({ tool: "google_ads_update_campaign_ad_urls", kind: "final_urls", entity_type: "ad", before: ["https://ex.com/a"], after: ["https://ex.com/c"] });
    expect(r.change_log.change_ids).toEqual([c.change_id]);
  });

  it("a dry run of the ad URL tools records nothing", async () => {
    const { mgr } = await setup();
    await mgr.updateAdFinalUrls(CID, "222", ["333"], "https://ex.com/b", false);
    await mgr.updateCampaignAdUrls(CID, "111", "https://ex.com/c", false);
    expect(await readChanges(logPath)).toEqual([]);
  });
});

describe("final URL revert", () => {
  it("restores an asset's URLs; an asset has no label surface, so nothing is labeled", async () => {
    const { mgr, state, labels, writes, reset } = await setup();
    await mgr.updateAssetUrls(CID, [{ asset_id: "900", final_urls: ["https://ex.com/pricing-2"] }]);
    const [change] = await readChanges(logPath);
    reset();
    const r: any = await mgr.revertChange(CID, change.change_id, { dry_run: false });
    expect(state.assets["900"].final_urls).toEqual(["https://ex.com/pricing"]);
    expect(writes.map((w) => w.via)).toEqual(["assets.update"]);
    expect(labels).toEqual([]);
    expect(r.audit_label).toBeNull();
    expect(r.audit_label_note).toMatch(/asset/i);
    const log = await readChanges(logPath);
    expect(log[1]).toMatchObject({ kind: "final_urls", before: ["https://ex.com/pricing-2"], after: ["https://ex.com/pricing"], reverts: change.change_id });
  });

  it("refuses an asset URL revert when the URL moved since", async () => {
    const { mgr, state, writes, reset } = await setup();
    await mgr.updateAssetUrls(CID, [{ asset_id: "900", final_urls: ["https://ex.com/pricing-2"] }]);
    const [change] = await readChanges(logPath);
    reset();
    state.assets["900"].final_urls = ["https://ex.com/pricing-3"];
    const err = await caught(mgr.revertChange(CID, change.change_id, { dry_run: false }));
    expect(err).toBeInstanceOf(ExpectedOldMismatch);
    expect(writes).toHaveLength(0);
  });

  it("restores an ad's URLs in place through AdService and labels the ad", async () => {
    const { mgr, state, labels, writes, reset } = await setup();
    await mgr.updateAdFinalUrls(CID, "222", ["333"], "https://ex.com/b", true);
    const [change] = await readChanges(logPath);
    reset();
    await mgr.revertChange(CID, change.change_id, { dry_run: false });
    expect(state.ads["222~333"].final_urls).toEqual(["https://ex.com/a"]);
    expect(writes.map((w) => w.via)).toEqual(["ads.update"]);
    expect(writes[0].ops[0]).toEqual({ resource_name: `customers/${CID}/ads/333`, final_urls: ["https://ex.com/a"] });
    expect(labels).toEqual([{ rns: [`customers/${CID}/adGroupAds/222~333`], type: "ad" }]);
  });

  it("refuses an ad URL revert when the URL moved since", async () => {
    const { mgr, state, writes, reset } = await setup();
    await mgr.updateCampaignAdUrls(CID, "111", "https://ex.com/c", true);
    const [change] = await readChanges(logPath);
    reset();
    state.ads["222~333"].final_urls = ["https://ex.com/d"];
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toBeInstanceOf(ExpectedOldMismatch);
    expect(writes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// New-budget swap
// ---------------------------------------------------------------------------

describe("new-budget swap", () => {
  async function swap(to = 110) {
    const s = await setup();
    const r: any = await s.mgr.updateCampaignBudget(CID, "111", to, true, { confirm_large_change: true, reason: "test", ...NO_OVERRIDE_LOG });
    const [change] = await readChanges(logPath);
    s.reset();
    return { ...s, change, result: r, newBudget: s.state.campaigns["111"].budget as string };
  }

  it("records the campaign's old and new budget", async () => {
    const { change, result, newBudget } = await swap();
    expect(newBudget).not.toBe("777");
    expect(change).toMatchObject({
      tool: "google_ads_update_campaign_budget",
      kind: "budget_swap",
      entity_type: "campaign",
      resource_name: `customers/${CID}/campaigns/111`,
      entity: 'campaign "Brand Search" (id 111)',
      campaign_id: "111",
      field: "campaign_budget",
      before: RN_BUDGET("777"),
      after: RN_BUDGET(newBudget),
    });
    expect(result.change_log.change_ids).toEqual([change.change_id]);
  });

  it("dry run shows both budgets and writes nothing", async () => {
    const { mgr, writes, change, newBudget } = await swap();
    const r: any = await mgr.revertChange(CID, change.change_id, {});
    expect(r).toMatchObject({ dry_run: true, live: RN_BUDGET(newBudget), restore_to: RN_BUDGET("777"), live_daily_budget: 110, restore_daily_budget: 100 });
    expect(writes).toHaveLength(0);
  });

  it("re-points the campaign at its old budget, labels it and records the revert", async () => {
    const { mgr, writes, state, labels, change, newBudget } = await swap();
    const r: any = await mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG });
    expect(state.campaigns["111"].budget).toBe("777");
    expect(writes.map((w) => w.via)).toEqual(["campaigns.update"]);
    expect(writes[0].ops[0]).toEqual({ resource_name: `customers/${CID}/campaigns/111`, campaign_budget: RN_BUDGET("777") });
    expect(labels).toEqual([{ rns: [`customers/${CID}/campaigns/111`], type: "campaign" }]);
    expect(r.reverted).toBe(true);
    const log = await readChanges(logPath);
    expect(log[1]).toMatchObject({ kind: "budget_swap", before: RN_BUDGET(newBudget), after: RN_BUDGET("777"), reverts: change.change_id });
  });

  it("validate_only sends the re-point with validate_only and changes nothing", async () => {
    const { mgr, writes, state, change, newBudget } = await swap();
    await mgr.revertChange(CID, change.change_id, { validate_only: true });
    expect(writes[0].opts?.validate_only).toBe(true);
    expect(state.campaigns["111"].budget).toBe(newBudget);
  });

  it("refuses when the campaign moved to another budget since", async () => {
    const { mgr, writes, state, change } = await swap();
    state.budgets["950"] = { amount: 110_000_000, status: 2, shared: true };
    state.campaigns["111"].budget = "950";
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toBeInstanceOf(ExpectedOldMismatch);
    expect(writes).toHaveLength(0);
  });

  it("refuses when the old budget was removed", async () => {
    const { mgr, writes, state, change } = await swap();
    state.budgets["777"].status = 3;
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toThrow(RevertRefused);
    expect(writes).toHaveLength(0);
  });

  it("refuses when the old, non-shared budget now belongs to another campaign", async () => {
    const { mgr, writes, state, change } = await swap();
    state.campaigns["130"] = { name: "Other", status: 2, budget: "777", type: MANUAL_CPC };
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toThrow(/another campaign/);
    expect(writes).toHaveLength(0);
  });

  it("refuses when the campaign is on a portfolio strategy now", async () => {
    const { mgr, writes, state, change } = await swap();
    state.campaigns["111"].portfolio = `customers/${CID}/biddingStrategies/5`;
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false })).rejects.toThrow(RevertRefused);
    expect(writes).toHaveLength(0);
  });

  it("a re-point that moves daily spend past the 20% ceiling needs confirm_large_change and a reason", async () => {
    const { mgr, writes, state, change } = await swap(200);
    await expect(mgr.revertChange(CID, change.change_id, { dry_run: false, ...NO_OVERRIDE_LOG })).rejects.toBeInstanceOf(MagnitudeCeilingBlocked);
    expect(writes).toHaveLength(0);
    await mgr.revertChange(CID, change.change_id, { dry_run: false, confirm_large_change: true, reason: "undo", ...NO_OVERRIDE_LOG });
    expect(state.campaigns["111"].budget).toBe("777");
  });
});

// ---------------------------------------------------------------------------
// planRevert and the tool description
// ---------------------------------------------------------------------------

describe("planRevert for the new kinds", () => {
  const base = { change_id: "chg_x", timestamp: "2026-12-16T00:00:00.000Z", customer_id: CID, entity: "x" };

  it("never restores an empty URL list (it would clear the URLs)", () => {
    const c = { ...base, tool: "t", kind: "final_urls", entity_type: "asset", resource_name: `customers/${CID}/assets/1`, field: "final_urls", before: [], after: ["https://a"] } as ChangeRecord;
    expect(() => planRevert(c, ["https://a"])).toThrow(RevertRefused);
  });

  it("never restores 'no target' on a strategy that requires one", () => {
    const c = { ...base, tool: "t", kind: "bid", entity_type: "campaign", resource_name: `customers/${CID}/campaigns/1`, field: "target_roas", strategy: "TARGET_ROAS", before: null, after: 3 } as ChangeRecord;
    expect(() => planRevert(c, 3, { strategy: "TARGET_ROAS" })).toThrow(RevertRefused);
  });

  it("refuses a budget swap whose before is not a budget resource name", () => {
    const c = { ...base, tool: "t", kind: "budget_swap", entity_type: "campaign", resource_name: `customers/${CID}/campaigns/1`, field: "campaign_budget", before: "777", after: RN_BUDGET("800") } as ChangeRecord;
    expect(() => planRevert(c, RN_BUDGET("800"))).toThrow(RevertRefused);
  });
});

describe("google_ads_revert_change description", () => {
  it("names the newly covered write tools and no longer says bids, URLs or swaps are uncovered", () => {
    const d = tools.find((t) => t.name === "google_ads_revert_change")!.description!;
    expect(d).not.toMatch(/Not covered yet: bids, final URLs, new-budget swaps/);
    for (const name of ["google_ads_update_campaign_bidding", "google_ads_update_asset_urls", "google_ads_update_ad_final_urls", "google_ads_update_campaign_ad_urls", "create_new_budget"]) {
      expect(d).toContain(name);
    }
  });
});
