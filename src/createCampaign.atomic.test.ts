/**
 * createCampaign is one atomic GoogleAdsService.mutate.
 *
 * Origin 2026-12-08: a Demand Gen create made the budget with
 * campaignBudgets.create, then Google refused the campaign create
 * (OPERATION_NOT_PERMITTED_FOR_CONTEXT on network_settings). The budget was
 * left behind as an orphan. Budget, campaign and campaign criteria now go in a
 * single mutateResources call linked by temporary resource names (-1 budget,
 * -2 campaign), so a refusal anywhere creates nothing.
 *
 * Fake customer only: no network, no credentials.
 */

import { describe, expect, it } from "vitest";

import { GoogleAdsManager } from "./index.js";

const CID = "1234567890";
const TEMP_BUDGET = `customers/${CID}/campaignBudgets/-1`;
const TEMP_CAMPAIGN = `customers/${CID}/campaigns/-2`;
const REAL_BUDGET = `customers/${CID}/campaignBudgets/555`;
const REAL_CAMPAIGN = `customers/${CID}/campaigns/777`;

function makeFake(opts: { fail?: Error } = {}) {
  const writes: string[] = [];
  const mutateCalls: Array<{ ops: any[]; options: any }> = [];
  const labelled: string[][] = [];
  const customer = {
    campaignBudgets: { async create() { writes.push("campaignBudgets.create"); return { results: [{ resource_name: REAL_BUDGET }] }; } },
    campaigns: { async create() { writes.push("campaigns.create"); return { results: [{ resource_name: REAL_CAMPAIGN }] }; } },
    campaignCriteria: { async create() { writes.push("campaignCriteria.create"); return { results: [] }; } },
    async mutateResources(ops: any[], options: any) {
      writes.push("mutateResources");
      mutateCalls.push({ ops, options });
      if (opts.fail) throw opts.fail;
      if (options?.validate_only) return { mutate_operation_responses: [] };
      return {
        mutate_operation_responses: ops.map((op) => {
          if (op.entity === "campaign_budget") return { campaign_budget_result: { resource_name: REAL_BUDGET } };
          if (op.entity === "campaign") return { campaign_result: { resource_name: REAL_CAMPAIGN } };
          return { campaign_criterion_result: { resource_name: `customers/${CID}/campaignCriteria/777~1` } };
        }),
      };
    },
  };
  const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
  (mgr as any).config = { defaults: {} };
  (mgr as any).getCustomer = () => customer;
  (mgr as any).autoLabelCreated = async (_cid: string, rns: string[]) => { labelled.push(rns); return undefined; };
  return { mgr, writes, mutateCalls, labelled };
}

const DG_INPUT = {
  name: "DG atomic",
  budget_amount_micros: 10_000_000,
  channel_type: "DEMAND_GEN" as const,
  geo_target_ids: ["2356"],
  language_id: "1000",
};

describe("createCampaign — one atomic mutate", () => {
  it("demand gen sends budget, campaign and criteria in ONE mutate linked by temp resource names", async () => {
    const fake = makeFake();
    await fake.mgr.createCampaign(CID, DG_INPUT);

    expect(fake.writes).toEqual(["mutateResources"]);
    const { ops, options } = fake.mutateCalls[0];
    expect(options).toEqual({ validate_only: false, partial_failure: false });
    expect(ops.map((o) => `${o.entity}.${o.operation}`)).toEqual([
      "campaign_budget.create",
      "campaign.create",
      "campaign_criterion.create",
      "campaign_criterion.create",
    ]);
    expect(ops[0].resource.resource_name).toBe(TEMP_BUDGET);
    expect(ops[0].resource.name).toBe("DG atomic Budget");
    expect(ops[0].resource.explicitly_shared).toBe(false);
    expect(ops[1].resource.resource_name).toBe(TEMP_CAMPAIGN);
    expect(ops[1].resource.campaign_budget).toBe(TEMP_BUDGET);
    expect(ops[2].resource).toEqual({ campaign: TEMP_CAMPAIGN, location: { geo_target_constant: "geoTargetConstants/2356" } });
    expect(ops[3].resource).toEqual({ campaign: TEMP_CAMPAIGN, language: { language_constant: "languageConstants/1000" } });
  });

  it("search sends budget and campaign in ONE mutate (no typed creates)", async () => {
    const fake = makeFake();
    await fake.mgr.createCampaign(CID, { name: "Search atomic", budget_amount_micros: 10_000_000 });

    expect(fake.writes).toEqual(["mutateResources"]);
    const { ops } = fake.mutateCalls[0];
    expect(ops.map((o) => `${o.entity}.${o.operation}`)).toEqual(["campaign_budget.create", "campaign.create"]);
    expect(ops[1].resource.campaign_budget).toBe(TEMP_BUDGET);
  });

  it("a refused campaign leaves no budget behind: the only write is the failed mutate", async () => {
    const err = new Error("OPERATION_NOT_PERMITTED_FOR_CONTEXT");
    const fake = makeFake({ fail: err });
    await expect(fake.mgr.createCampaign(CID, DG_INPUT)).rejects.toThrow(/OPERATION_NOT_PERMITTED_FOR_CONTEXT/);
    expect(fake.writes.every((w) => w === "mutateResources")).toBe(true);
    expect(fake.writes).not.toContain("campaignBudgets.create");
    expect(fake.labelled).toEqual([]);
  });

  it("returns the real campaign and budget resource names and labels the campaign", async () => {
    const fake = makeFake();
    const res: any = await fake.mgr.createCampaign(CID, DG_INPUT);
    expect(res.results).toEqual([{ resource_name: REAL_CAMPAIGN }]);
    expect(res.budget_resource_name).toBe(REAL_BUDGET);
    expect(fake.labelled).toEqual([[REAL_CAMPAIGN]]);
  });

  it("validate_only sends the same ops with validate_only=true and creates, labels nothing", async () => {
    const fake = makeFake();
    const res: any = await fake.mgr.createCampaign(CID, { ...DG_INPUT, validate_only: true } as any);
    expect(fake.mutateCalls).toHaveLength(1);
    expect(fake.mutateCalls[0].options).toEqual({ validate_only: true, partial_failure: false });
    expect(fake.mutateCalls[0].ops).toHaveLength(4);
    expect(fake.labelled).toEqual([]);
    expect(res).toMatchObject({ validate_only: true, passed: true });
    expect(res.payload.campaign.resource_name).toBe(TEMP_CAMPAIGN);
  });
});
