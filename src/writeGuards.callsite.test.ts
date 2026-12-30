/**
 * Call-site tests for the write guards (URL lint, campaign-name timeframe and
 * RTG tokens). Each guarded GoogleAdsManager method runs against a fake
 * customer that records every mutate, with a real write_guards.json in a temp
 * client folder:
 *
 *   * a finding refuses with WriteGuardRefused and the mutate is NEVER called;
 *   * confirm_override + reason lets the write through and logs the override;
 *   * no policy file: nothing is checked and write_guards.source is "default-off".
 *
 * No network, no credentials.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GoogleAdsManager } from "./index.js";
import { WriteGuardRefused } from "./writeGuardCheck.js";
import { GUARD_POLICY_RELATIVE_PATH } from "./writeGuardPolicy.js";

const CID = "1234567890";
const GOOD = "https://example.com/p?utm_source=google&utm_medium=search_pd";
const BAD = "https://example.com/p?utm_source=gogle&utm_medium=search_pd";
const Q4 = "NAM.ALL.AA.AD.SOP.DIR.Google.Search.ALL.MOFU_Topic.Q4_26";
const RTG_NAME = "NAM.ALL.AA.AD.SOP.DIR.Google.Banner.ALL.MOFU_RTG.Q4_26";

const POLICY = {
  url_lint: {
    required_params: ["utm_source", "utm_medium"],
    sources: ["google"],
    mediums: ["search_pd"],
    url_rules: { require_https: true },
  },
  name_tokens: { timeframe: true, rtg: true, max_name_length: 80 },
};

function clientFolder(policy?: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "wg-callsite-"));
  if (policy !== undefined) {
    mkdirSync(join(dir, "google_ads", "config"), { recursive: true });
    writeFileSync(join(dir, GUARD_POLICY_RELATIVE_PATH), JSON.stringify(policy));
  }
  return dir;
}

interface World {
  campaignName?: string;
  endDateTime?: string;
  listType?: number | string;
  channelType?: number;
}

function makeFake(world: World = {}) {
  const writes: string[] = [];
  const result = (ops: any) => {
    const list = Array.isArray(ops) ? ops : [ops];
    return {
      results: list.map((o: any, i: number) => ({ resource_name: o?.resource_name ?? `customers/${CID}/assets/${900 + i}` })),
      mutate_operation_responses: [
        { ad_group_ad_result: { resource_name: `customers/${CID}/adGroupAds/111~2` }, campaign_result: { resource_name: `customers/${CID}/campaigns/9` } },
      ],
    };
  };
  const name = world.campaignName ?? Q4;
  const query = async (gaql: string) => {
    if (/FROM ad_group_criterion|FROM campaign_criterion/.test(gaql)) return [];
    if (/FROM user_list/.test(gaql)) {
      return [{ user_list: { id: 55, name: "List", type: world.listType ?? 7, resource_name: `customers/${CID}/userLists/55` } }];
    }
    if (/FROM audience\b/.test(gaql)) {
      return [{ audience: { dimensions: [{ audience_segments: { segments: [{ user_list: { user_list: `customers/${CID}/userLists/55` } }] } }] } }];
    }
    if (/FROM ad_group\b/.test(gaql)) {
      return [{ ad_group: { id: 111, targeting_setting: { target_restrictions: [{ targeting_dimension: 3, bid_only: true }] } }, campaign: { id: 9, name, advertising_channel_type: world.channelType ?? 14 } }];
    }
    if (/FROM campaign\b/.test(gaql)) {
      return [{ campaign: { id: 9, name, status: 2, end_date_time: world.endDateTime ?? "2026-12-31 23:59:59", advertising_channel_type: 2 } }];
    }
    if (/FROM asset\b/.test(gaql)) {
      return [{ asset: { id: 700, type: 13, final_urls: [GOOD], sitelink_asset: { link_text: "Docs" } } }];
    }
    if (/FROM ad_group_ad\b/.test(gaql)) {
      return [{ ad_group_ad: { resource_name: `customers/${CID}/adGroupAds/111~2`, ad: { id: 2, type: 15, final_urls: [GOOD] }, status: 2 }, ad_group: { id: 111, name: "AG" }, campaign: { name } }];
    }
    return [];
  };
  // Every service's every method records a write; query reads canned state.
  const service = (svc: string) =>
    new Proxy({}, { get: (_t, method: string) => async (ops: any) => { writes.push(`${svc}.${method}`); return result(ops); } });
  const customer: any = new Proxy(
    {},
    {
      get: (_t, prop: string) => {
        if (prop === "query") return query;
        if (prop === "then") return undefined;
        if (prop === "mutateResources") return async (ops: any) => { writes.push("mutateResources"); return result(ops); };
        return service(prop);
      },
    }
  );
  return { customer, writes };
}

function makeManager(folder: string, customer: any): GoogleAdsManager {
  const mgr: any = Object.create(GoogleAdsManager.prototype);
  mgr.config = {
    google_ads: { mcc_customer_id: "" },
    clients: { c: { customer_id: CID, name: "C", folder } },
    defaults: { create_paused: true, label_prefix: "claude-", require_approval_for_enable: true },
  };
  mgr.getCustomer = () => customer;
  mgr.autoLabelCreated = async () => null;
  mgr.applyCustomLabels = async () => {};
  return mgr as GoogleAdsManager;
}

async function expectRefused(p: Promise<unknown>, writes: string[], match?: RegExp): Promise<WriteGuardRefused> {
  let err: any;
  try {
    await p;
  } catch (e) {
    err = e;
  }
  expect(err, "expected WriteGuardRefused").toBeInstanceOf(WriteGuardRefused);
  if (match) expect(err.message).toMatch(match);
  expect(err.message).toContain("No write was made");
  expect(writes, "a refused write must not call any mutate").toEqual([]);
  return err;
}

const DG_INPUT = {
  ad_group_id: "111",
  business_name: "Example Org",
  call_to_action: "LEARN_MORE",
  marketing_image_asset_ids: ["123"],
  headlines: ["Headline 1", "Headline 2"],
  descriptions: ["Description 1", "Description 2"],
};

const LEAD_FORM = {
  name: "Report Lead Form",
  business_name: "Example Org",
  call_to_action: "DOWNLOAD",
  call_to_action_description: "Get the free report",
  headline: "Benchmark Report 2026",
  description: "Free benchmarks for your team.",
  privacy_policy_url: "https://example.com/privacy/",
  post_submit_headline: "Thanks - check email",
  post_submit_description: "Your copy of the report is on its way.",
  post_submit_call_to_action: "VISIT_SITE",
  desired_intent: "HIGH_INTENT",
  fields: ["FULL_NAME", "WORK_EMAIL", "COMPANY_NAME", "JOB_TITLE"],
};

/** One refusal case per URL-setting tool: the bad URL must stop the mutate. */
const URL_TOOLS: Array<[string, (m: GoogleAdsManager, url: string, g: any) => Promise<unknown>]> = [
  ["google_ads_create_responsive_search_ad", (m, url, g) =>
    m.createResponsiveSearchAd(CID, { ad_group_id: "111", final_urls: [url], headlines: ["a"], descriptions: ["b"], path1: "p", path2: "q" }, g)],
  ["google_ads_create_demand_gen_multi_asset_ad", (m, url, g) => m.createDemandGenMultiAssetAd(CID, { ...DG_INPUT, final_urls: [url] } as any, g)],
  ["google_ads_update_campaign_tracking", (m, url, g) => m.updateCampaignTracking(CID, "9", { tracking_url_template: url.replace("https://example.com/p", "{lpurl}") + "&x={bogus}" }, g)],
  ["google_ads_update_asset_urls", (m, url, g) => m.updateAssetUrls(CID, [{ asset_id: "700", final_urls: [url] }], g)],
  ["google_ads_create_sitelink", (m, url, g) => m.createSitelink(CID, { link_text: "Docs", final_urls: [url] }, g)],
  ["google_ads_replace_sitelink_url", (m, url, g) => m.replaceSitelinkUrl(CID, { old_asset_id: "700", new_final_urls: [url] }, g)],
  ["google_ads_create_page_feed", (m, url, g) => m.createPageFeed(CID, { campaign_id: "9", name: "Feed", urls: [url] }, g)],
  ["google_ads_create_lead_form_asset", (m, url, g) => m.createLeadFormAsset(CID, { ...LEAD_FORM, final_urls: [url] } as any, g)],
  ["google_ads_update_campaign_ad_urls", (m, url, g) => m.updateCampaignAdUrls(CID, "9", url, true, g)],
  ["google_ads_update_ad_final_urls", (m, url, g) => m.updateAdFinalUrls(CID, "111", ["2"], url, true, g)],
];

describe("URL lint: every URL-setting tool refuses a failing URL before the mutate", () => {
  for (const [tool, call] of URL_TOOLS) {
    it(tool, async () => {
      const fake = makeFake();
      const mgr = makeManager(clientFolder(POLICY), fake.customer);
      const err = await expectRefused(call(mgr, BAD, {}), fake.writes);
      expect(err.tool).toBe(tool);
      expect(err.findings.length).toBeGreaterThan(0);
    });
  }

  it("the tracking template case is refused for the unknown macro, not for lacking https", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const err = await expectRefused(
      mgr.updateCampaignTracking(CID, "9", { tracking_url_template: "{lpurl}?utm_source=google&utm_medium=search_pd&x={bogus}" }),
      fake.writes
    );
    expect(err.findings.join(" ")).toMatch(/\{bogus\} is not a ValueTrack parameter/);
    expect(err.findings.join(" ")).not.toMatch(/https/);
  });

  it("confirm_override without a reason still refuses", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(
      mgr.createSitelink(CID, { link_text: "Docs", final_urls: [BAD] }, { confirm_override: true }),
      fake.writes,
      /without a reason/
    );
  });

  it("confirm_override + reason writes and records the override", async () => {
    const fake = makeFake();
    const folder = clientFolder(POLICY);
    const logPath = join(folder, "overrides.jsonl");
    const mgr = makeManager(folder, fake.customer);
    const out: any = await mgr.createSitelink(
      CID,
      { link_text: "Docs", final_urls: [BAD] },
      { confirm_override: true, reason: "vendor page, no UTMs by agreement", overrideLog: { logPath, webhookUrl: null, slackToken: null, slackChannel: null } }
    );
    expect(fake.writes).toEqual(["assets.create"]);
    expect(out.write_guards).toMatchObject({ source: "policy-file", checked: ["url_lint"], override: true });
    const line = JSON.parse(readFileSync(logPath, "utf-8").trim().split("\n").pop()!);
    expect(line).toMatchObject({ tool: "google_ads_create_sitelink", reason: "vendor page, no UTMs by agreement", kind: "write_guard" });
  });

  it("a clean URL writes with no findings", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.updateAdFinalUrls(CID, "111", ["2"], GOOD, true);
    expect(fake.writes).toEqual(["ads.update"]);
    expect(out.write_guards).toMatchObject({ source: "policy-file", findings: [], override: false });
  });

  it("a dry run reports findings without refusing or writing", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.updateCampaignAdUrls(CID, "9", BAD, false);
    expect(fake.writes).toEqual([]);
    expect(out.write_guards.dry_run).toBe(true);
    expect(out.write_guards.findings.length).toBeGreaterThan(0);
  });

  it("no policy file: default-off, nothing checked, the write goes through", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(), fake.customer);
    const out: any = await mgr.createSitelink(CID, { link_text: "Docs", final_urls: [BAD] });
    expect(fake.writes).toEqual(["assets.create"]);
    expect(out.write_guards).toEqual({ source: "default-off", checked: [] });
  });

  it("a malformed policy file refuses (never falls back to off)", async () => {
    const fake = makeFake();
    const folder = clientFolder();
    mkdirSync(join(folder, "google_ads", "config"), { recursive: true });
    writeFileSync(join(folder, GUARD_POLICY_RELATIVE_PATH), "{ nope");
    const mgr = makeManager(folder, fake.customer);
    await expect(mgr.createSitelink(CID, { link_text: "Docs", final_urls: [GOOD] })).rejects.toThrow(/not valid JSON/);
    expect(fake.writes).toEqual([]);
  });
});

describe("timeframe token: create, rename and end-date change", () => {
  it("create_campaign refuses a timeframe that does not contain the end date", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(
      mgr.createCampaign(CID, { name: Q4, budget_amount_micros: 10_000_000, channel_type: "DEMAND_GEN", end_date: "2027-01-15" } as any),
      fake.writes,
      /Timeframe 'Q4_26'/
    );
  });

  it("create_campaign refuses a dated token on an open-ended flight", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(
      mgr.createCampaign(CID, { name: Q4, budget_amount_micros: 10_000_000, channel_type: "DEMAND_GEN" } as any),
      fake.writes,
      /no end date/
    );
  });

  it("create_campaign refuses an 82-char name under an 80-char cap", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const longName = "NAM.ALL.AA.AD.SOP.DIR.LinkedIn.Banner.ALL.MOFU_Rpts_ZeroTrust_Topic_Gov_LGF.Ever01";
    expect(longName.length).toBeGreaterThan(80);
    await expectRefused(
      mgr.createCampaign(CID, { name: longName, budget_amount_micros: 10_000_000, channel_type: "DEMAND_GEN" } as any),
      fake.writes,
      /exceeds 80 characters/
    );
  });

  it("rename_campaign checks the new name against the live flight end", async () => {
    const fake = makeFake({ endDateTime: "2027-02-28 23:59:59" });
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(mgr.renameCampaign(CID, "9", Q4), fake.writes, /2027-02-28/);
  });

  it("rename_campaign: no end date in Google (2037 sentinel) needs 'Ever'", async () => {
    const fake = makeFake({ endDateTime: "2037-12-30 23:59:59" });
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(mgr.renameCampaign(CID, "9", Q4), fake.writes, /no end date/);
    const ok = makeFake({ endDateTime: "2037-12-30 23:59:59" });
    await makeManager(clientFolder(POLICY), ok.customer).renameCampaign(CID, "9", Q4.replace("Q4_26", "Ever"));
    expect(ok.writes).toEqual(["campaigns.update"]);
  });

  it("update_campaign_end_date: a 23:59:59 end on the quarter's last day stays in the quarter", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.updateCampaignEndDate(CID, ["9"], "2026-12-31");
    expect(fake.writes).toEqual(["campaigns.update"]);
    expect(out.write_guards).toMatchObject({ source: "policy-file", findings: [] });
  });

  it("update_campaign_end_date refuses an end date outside the name's timeframe", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(mgr.updateCampaignEndDate(CID, ["9"], "2027-01-01"), fake.writes, /Q1_27/);
  });

  it("update_campaign_end_date dry run reports the finding without refusing", async () => {
    const fake = makeFake();
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.updateCampaignEndDate(CID, ["9"], "2027-01-01", undefined, { dry_run: true });
    expect(fake.writes).toEqual([]);
    expect(out.write_guards.findings).toHaveLength(1);
  });
});

describe("RTG token: audience attach", () => {
  it("attach_user_list_audience refuses a non-site-visitor list on an RTG campaign", async () => {
    const fake = makeFake({ campaignName: RTG_NAME, listType: 7 }); // CRM_BASED
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(mgr.attachUserListAudience(CID, ["111"], "55", "TARGETING"), fake.writes, /says retargeting/);
  });

  it("attach_user_list_audience allows a REMARKETING list (OBSERVATION counts as targeted)", async () => {
    const fake = makeFake({ campaignName: RTG_NAME, listType: 2 });
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.attachUserListAudience(CID, ["111"], "55", "OBSERVATION");
    expect(fake.writes).toEqual(["adGroupCriteria.create"]);
    expect(out.write_guards).toMatchObject({ checked: ["rtg"], findings: [] });
  });

  it("attach_campaign_user_list refuses a positive non-site-visitor list on an RTG campaign", async () => {
    const fake = makeFake({ campaignName: RTG_NAME, listType: 7 });
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(
      mgr.attachCampaignUserList(CID, ["9"], "55", { accept_restricted_delivery: true }),
      fake.writes,
      /says retargeting/
    );
  });

  it("attach_campaign_user_list allows a REMARKETING list, and never runs the check on an exclusion", async () => {
    const ok = makeFake({ campaignName: RTG_NAME, listType: 2 });
    const out: any = await makeManager(clientFolder(POLICY), ok.customer).attachCampaignUserList(CID, ["9"], "55", { accept_restricted_delivery: true });
    expect(ok.writes).toContain("campaignCriteria.create");
    expect(out.write_guards).toMatchObject({ checked: ["rtg"], findings: [] });
    const neg = makeFake({ campaignName: RTG_NAME, listType: 7 });
    await makeManager(clientFolder(POLICY), neg.customer).attachCampaignUserList(CID, ["9"], "55", { negative: true });
    expect(neg.writes).toContain("campaignCriteria.create");
  });

  it("create_and_attach_audience_bundle refuses before creating the Audience", async () => {
    const fake = makeFake({ campaignName: RTG_NAME, listType: 9 }); // LOOKALIKE
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await expectRefused(mgr.createAndAttachAudienceBundle(CID, "Bundle", "", ["55"], ["111"]), fake.writes, /says retargeting/);
  });

  it("create_and_attach_audience_bundle reads an existing Audience's lists", async () => {
    const fake = makeFake({ campaignName: RTG_NAME, listType: 5 }); // RULE_BASED
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    const out: any = await mgr.createAndAttachAudienceBundle(CID, "", "", [], ["111"], "321");
    expect(fake.writes).toEqual(["adGroupCriteria.create"]);
    expect(out.write_guards).toMatchObject({ findings: [] });
  });

  it("a non-RTG campaign name never needs a site-visitor list", async () => {
    const fake = makeFake({ listType: 7 });
    const mgr = makeManager(clientFolder(POLICY), fake.customer);
    await mgr.attachUserListAudience(CID, ["111"], "55");
    expect(fake.writes).toEqual(["adGroupCriteria.create"]);
  });
});
