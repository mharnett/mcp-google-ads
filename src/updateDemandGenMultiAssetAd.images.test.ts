/**
 * google_ads_update_demand_gen_multi_asset_ad can APPEND image assets to a
 * Demand Gen multi-asset ad in place (same ad id), the edit the Google Ads UI
 * "Improve your Demand Gen ads" flow makes. Checked with validate_only against
 * a live DG ad on 2026-12-15: resending the current landscape list,
 * adding one landscape image and adding to all three orientations were all
 * accepted through AdService.
 *
 * Append-only by design: the API replaces a whole image list, so a caller that
 * passed a list would drop any image it forgot (e.g. the branded variant).
 * The tool reads the live list and sends live + new.
 */

import { describe, expect, it } from "vitest";
import { GoogleAdsApi, resources } from "google-ads-api";

import { GoogleAdsManager } from "./index.js";
import { normalizeUpdateDemandGenMultiAssetAdArgs } from "./assetHelpers.js";
import { tools } from "./tools.js";

const CID = "1234567890";
const AD_ID = "11";
const asset = (id: string) => ({ asset: `customers/${CID}/assets/${id}` });

function liveRow() {
  return {
    ad_group_ad: {
      resource_name: `customers/${CID}/adGroupAds/7~${AD_ID}`,
      status: 2,
      ad: {
        id: AD_ID,
        type: 40,
        demand_gen_multi_asset_ad: {
          headlines: [{ text: "Old headline one" }],
          descriptions: [{ text: "Old description" }],
          marketing_images: [asset("101"), asset("102")],
          square_marketing_images: [asset("201")],
          portrait_marketing_images: [asset("301")],
          logo_images: [asset("401")],
        },
      },
    },
    ad_group: { id: "7", name: "Ad group 7" },
    campaign: { name: "Campaign" },
  };
}

function setup() {
  const writes: { ops: any; opts: any }[] = [];
  const queries: string[] = [];
  const customer: any = {
    query: async (q: string) => {
      queries.push(q);
      return [liveRow()];
    },
    ads: {
      update: async (ops: any, opts: any) => {
        writes.push({ ops, opts });
        return { results: ops.map((o: any) => ({ resource_name: o.resource_name })) };
      },
    },
  };
  const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
  (mgr as any).config = { defaults: {} };
  (mgr as any).getCustomer = () => customer;
  (mgr as any).autoLabelCreated = async () => {};
  return { mgr, writes, queries };
}

function mask(w: { ops: any; opts: any }) {
  const c: any = new GoogleAdsApi({ client_id: "x", client_secret: "y", developer_token: "z" }).Customer({
    customer_id: CID,
    refresh_token: "r",
  });
  const req = c.buildRequest(c.buildOperations("update", w.ops, resources.Ad), w.opts);
  return req.operations[0].update_mask.paths.filter((p: string) => p !== "resource_name");
}

describe("appending images to a DG multi-asset ad", () => {
  it("sends the live landscape list plus the new asset, live images first", async () => {
    const { mgr, writes } = setup();
    const result: any = await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      add_marketing_image_asset_ids: ["103"],
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].ops[0]).toEqual({
      resource_name: `customers/${CID}/ads/${AD_ID}`,
      demand_gen_multi_asset_ad: { marketing_images: [asset("101"), asset("102"), asset("103")] },
    });
    expect(result.success).toBe(true);
    expect(result.images_added).toEqual({ marketing_images: [`customers/${CID}/assets/103`] });
  });

  it("the update mask names only the image lists that grew; copy is untouched", async () => {
    const { mgr, writes } = setup();
    await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      add_square_marketing_image_asset_ids: ["202"],
      add_portrait_marketing_image_asset_ids: ["302"],
    });
    expect(mask(writes[0]).sort()).toEqual([
      "demand_gen_multi_asset_ad.portrait_marketing_images",
      "demand_gen_multi_asset_ad.square_marketing_images",
    ]);
  });

  it("reads the live image lists in the same query that checks the ad type", async () => {
    const { mgr, queries } = setup();
    await mgr.updateDemandGenMultiAssetAd(CID, { ad_resource_name: AD_ID, add_logo_image_asset_ids: ["402"] });
    for (const f of ["marketing_images", "square_marketing_images", "portrait_marketing_images", "logo_images"]) {
      expect(queries[0]).toContain(`ad_group_ad.ad.demand_gen_multi_asset_ad.${f}`);
    }
  });

  it("accepts asset resource names as well as numeric ids", async () => {
    const { mgr, writes } = setup();
    await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      add_logo_image_asset_ids: [`customers/${CID}/assets/402`],
    });
    expect(writes[0].ops[0].demand_gen_multi_asset_ad.logo_images).toEqual([asset("401"), asset("402")]);
  });

  it("skips an asset already on the ad and reports it, without duplicating it", async () => {
    const { mgr, writes } = setup();
    const result: any = await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      add_marketing_image_asset_ids: ["102", "103"],
    });
    expect(writes[0].ops[0].demand_gen_multi_asset_ad.marketing_images).toEqual([
      asset("101"),
      asset("102"),
      asset("103"),
    ]);
    expect(result.images_already_present).toEqual({ marketing_images: [`customers/${CID}/assets/102`] });
  });

  it("refuses, with no write, when every image is already on the ad and no copy is passed", async () => {
    const { mgr, writes } = setup();
    await expect(
      mgr.updateDemandGenMultiAssetAd(CID, { ad_resource_name: AD_ID, add_marketing_image_asset_ids: ["101"] })
    ).rejects.toThrow(/already on the ad/);
    expect(writes).toHaveLength(0);
  });

  it("refuses a non-numeric asset id with no write", async () => {
    const { mgr, writes } = setup();
    await expect(
      mgr.updateDemandGenMultiAssetAd(CID, { ad_resource_name: AD_ID, add_marketing_image_asset_ids: ["abc"] })
    ).rejects.toThrow(/image asset id/i);
    expect(writes).toHaveLength(0);
  });

  it("copy and images go out in one update", async () => {
    const { mgr, writes } = setup();
    const result: any = await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      headlines: ["New headline one"],
      add_marketing_image_asset_ids: ["103"],
    });
    expect(writes).toHaveLength(1);
    expect(mask(writes[0]).sort()).toEqual([
      "demand_gen_multi_asset_ad.headlines",
      "demand_gen_multi_asset_ad.marketing_images",
    ]);
    expect(result.updated_fields.sort()).toEqual(["headlines", "marketing_images"]);
  });

  it("validate_only carries through with images", async () => {
    const { mgr, writes } = setup();
    const result: any = await mgr.updateDemandGenMultiAssetAd(CID, {
      ad_resource_name: AD_ID,
      add_marketing_image_asset_ids: ["103"],
      validate_only: true,
    });
    expect(writes[0].opts.validate_only).toBe(true);
    expect(result.validate_only).toBe(true);
  });
});

describe("normalizer and tool contract for image appends", () => {
  it("the normalizer carries the four add_* lists through", () => {
    const n = normalizeUpdateDemandGenMultiAssetAdArgs({
      customer_id: CID,
      ad_resource_name: AD_ID,
      add_marketing_image_asset_ids: ["1"],
      add_square_marketing_image_asset_ids: ["2"],
      add_portrait_marketing_image_asset_ids: ["3"],
      add_logo_image_asset_ids: ["4"],
    });
    expect(n.input.add_marketing_image_asset_ids).toEqual(["1"]);
    expect(n.input.add_square_marketing_image_asset_ids).toEqual(["2"]);
    expect(n.input.add_portrait_marketing_image_asset_ids).toEqual(["3"]);
    expect(n.input.add_logo_image_asset_ids).toEqual(["4"]);
  });

  it("the tool schema exposes the four add_* lists as string arrays", () => {
    const tool = tools.find((t) => t.name === "google_ads_update_demand_gen_multi_asset_ad")!;
    const props = (tool.inputSchema as any).properties;
    for (const k of [
      "add_marketing_image_asset_ids",
      "add_square_marketing_image_asset_ids",
      "add_portrait_marketing_image_asset_ids",
      "add_logo_image_asset_ids",
    ]) {
      expect(props[k]?.type).toBe("array");
      expect(props[k]?.items?.type).toBe("string");
    }
    expect(tool.description).not.toMatch(/Images[^.]*are not edited here/);
  });
});
