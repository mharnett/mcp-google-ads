/**
 * updateCampaignAdUrls must repoint ads IN PLACE through AdService
 * (customer.ads.update on customers/X/ads/Y), the mechanism updateAdFinalUrls
 * has used since it was verified live on 2026-10-07.
 *
 * Before this, it sent `adGroupAds.update([{resource_name, ad: {final_urls}}])`,
 * a nested `ad` through AdGroupAdService, which Google answers with
 * IMMUTABLE_FIELD (see updateAdFinalUrls.inPlace.test.ts). The mocked tests
 * passed because a fake accepts any shape.
 */

import { describe, expect, it } from "vitest";

import { GoogleAdsManager } from "./index.js";

const CID = "1234567890";
const CAMPAIGN_ID = "31";
const NEW_URL = "https://example.com/new-page";

function row(agId: string, adId: string, type: number, campaignId = CAMPAIGN_ID) {
  return {
    ad_group_ad: {
      resource_name: `customers/${CID}/adGroupAds/${agId}~${adId}`,
      ad: { id: Number(adId), type, final_urls: ["https://example.com/old-page"] },
      status: 2,
    },
    ad_group: { id: Number(agId), name: `AG ${agId}` },
    campaign: { id: Number(campaignId), name: `Campaign ${campaignId}` },
  };
}

function makeFakeCustomer(campaignRows: any[], otherRows: any[] = []) {
  const adUpdates: any[] = [];
  const adGroupAdUpdates: any[] = [];
  const queries: string[] = [];
  const customer = {
    async query(gaql: string) {
      queries.push(gaql);
      if (/FROM\s+ad_group_ad\b/i.test(gaql) && /campaign\.id\s*=\s*31/.test(gaql)) return campaignRows;
      if (/FROM\s+ad_group_ad\b/i.test(gaql) && /ad_group_ad\.ad\.id\s+IN/i.test(gaql)) return otherRows;
      if (/FROM\s+label\b/i.test(gaql)) return [{ label: { resource_name: `customers/${CID}/labels/1`, name: "x" } }];
      return [];
    },
    ads: {
      async update(ops: any[]) {
        adUpdates.push(...ops);
        return { results: ops.map(o => ({ resource_name: o.resource_name })) };
      },
    },
    adGroupAds: {
      async update(ops: any[]) {
        adGroupAdUpdates.push(...ops);
        return { results: ops.map(() => ({ resource_name: "x" })) };
      },
    },
    adGroupAdLabels: { async create(ops: any[]) { return { results: ops.map(() => ({ resource_name: "x" })) }; } },
    labels: { async create(ops: any[]) { return { results: ops.map(() => ({ resource_name: `customers/${CID}/labels/1` })) }; } },
  };
  return { customer, adUpdates, adGroupAdUpdates, queries };
}

function makeManager(customer: any) {
  const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
  (mgr as any).getCustomer = () => customer;
  (mgr as any).urlWriteGuard = async () => ({ report: [], logOverride: async () => ({}) });
  return mgr;
}

describe("updateCampaignAdUrls edits ads in place via AdService", () => {
  it("writes final_urls through ads.update on the Ad resource, never a nested adGroupAds.update", async () => {
    const f = makeFakeCustomer([row("41", "51", 15), row("42", "52", 40)]);
    const out: any = await makeManager(f.customer).updateCampaignAdUrls(CID, CAMPAIGN_ID, NEW_URL, true);

    expect(f.adGroupAdUpdates).toEqual([]);
    expect(f.adUpdates).toEqual([
      { resource_name: `customers/${CID}/ads/51`, final_urls: [NEW_URL] },
      { resource_name: `customers/${CID}/ads/52`, final_urls: [NEW_URL] },
    ]);
    expect(out.ads_updated).toBe(2);
    expect(out.mechanism).toMatch(/AdService/);
  });

  it("sends one operation per Ad when the same Ad is linked into two ad groups of the campaign", async () => {
    const f = makeFakeCustomer([row("41", "51", 15), row("42", "51", 15)]);
    const out: any = await makeManager(f.customer).updateCampaignAdUrls(CID, CAMPAIGN_ID, NEW_URL, true);

    expect(f.adUpdates.map(o => o.resource_name)).toEqual([`customers/${CID}/ads/51`]);
    expect(out.ads_updated).toBe(1);
  });

  it("refuses to apply when the campaign holds an ad type whose final_urls the API can't edit", async () => {
    const f = makeFakeCustomer([row("41", "51", 15), row("41", "53", 30)]);
    await expect(makeManager(f.customer).updateCampaignAdUrls(CID, CAMPAIGN_ID, NEW_URL, true)).rejects.toThrow(/53/);
    expect(f.adUpdates).toEqual([]);
  });

  it("dry run lists non-editable ads and links to the same Ad in other campaigns", async () => {
    const f = makeFakeCustomer([row("41", "51", 15), row("41", "53", 30)], [row("41", "51", 15), row("77", "51", 15, "99")]);
    const out: any = await makeManager(f.customer).updateCampaignAdUrls(CID, CAMPAIGN_ID, NEW_URL, false);

    expect(out.dry_run).toBe(true);
    expect(out.non_editable_ad_ids).toEqual(["53"]);
    expect(out.other_links).toEqual([expect.objectContaining({ ad_id: "51", ad_group: "AG 77", campaign: "Campaign 99" })]);
    expect(f.adUpdates).toEqual([]);
  });
});
