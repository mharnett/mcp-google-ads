import { describe, it, expect } from "vitest";
import { buildAdGroupCreatePayload } from "./adGroupBuilder.js";
import { enums } from "google-ads-api";

describe("buildAdGroupCreatePayload", () => {
  it("defaults to SEARCH_STANDARD when type not specified (back-compat)", () => {
    const payload = buildAdGroupCreatePayload({
      customer_id_clean: "1234567890",
      name: "AG1",
      campaign_id: "555",
    });

    expect(payload.type).toBe(enums.AdGroupType.SEARCH_STANDARD);
    expect(payload.type).toBe(2);
    expect(payload.campaign).toBe("customers/1234567890/campaigns/555");
    expect(payload.status).toBe(enums.AdGroupStatus.PAUSED);
    expect(payload.cpc_bid_micros).toBe(1_000_000);
  });

  it("type=DEMAND_GEN_MULTI_ASSET_AD_GROUP emits string name (not integer) to avoid unknown-enum serialization", () => {
    // v23 enum map lacks value 21; integer 21 gets JSON-serialized as
    // "UNKNOWN_ENUM_VALUE_AdGroupType_21" which the API rejects. Use the
    // string name "DEMAND_GEN_MULTI_ASSET_AD_GROUP" which passes through
    // JSON/REST serialization correctly.
    const payload = buildAdGroupCreatePayload({
      customer_id_clean: "1234567890",
      name: "DG AG",
      campaign_id: "777",
      type: "DEMAND_GEN_MULTI_ASSET_AD_GROUP",
      demand_gen_channels: ["DISCOVER"],
    });

    expect(payload.type).toBe("DEMAND_GEN_MULTI_ASSET_AD_GROUP");
  });

  it("DG ad group has Optimized Targeting explicitly disabled at creation", () => {
    // Google's default is optimized_targeting_enabled = true, which expands
    // beyond attached audiences. Our policy is OFF on every DG ad group.
    const payload = buildAdGroupCreatePayload({
      customer_id_clean: "1234567890",
      name: "DG AG",
      campaign_id: "777",
      type: "DEMAND_GEN_MULTI_ASSET_AD_GROUP",
      demand_gen_channels: ["DISCOVER"],
    });

    expect(payload.optimized_targeting_enabled).toBe(false);
  });

  it("Search ad group does not set optimized_targeting_enabled (field is DG/Display-only)", () => {
    const payload = buildAdGroupCreatePayload({
      customer_id_clean: "1234567890",
      name: "AG1",
      campaign_id: "555",
    });

    expect(payload.optimized_targeting_enabled).toBeUndefined();
  });

  // Origin 2026-12-11: INDIA DG Core - Practical Exec Guide to DLP was built
  // through this tool on 2026-12-08 with no channel selection. Google's
  // default (all Google-owned channels) applied, so it served mostly on
  // YouTube while its Discover-only siblings did not. Channels are now a
  // required, explicit choice for every Demand Gen ad group.
  describe("Demand Gen channel controls", () => {
    const dg = (demand_gen_channels?: any) =>
      buildAdGroupCreatePayload({
        customer_id_clean: "1234567890",
        name: "DG AG",
        campaign_id: "777",
        type: "DEMAND_GEN_MULTI_ASSET_AD_GROUP",
        demand_gen_channels,
      });

    it("refuses a DG ad group with no channels (Google would default to all)", () => {
      expect(() => dg()).toThrow(/demand_gen_channels/);
      expect(() => dg([])).toThrow(/demand_gen_channels/);
    });

    it("refuses an unknown channel name", () => {
      expect(() => dg(["DISCOVER", "TIKTOK"])).toThrow(/TIKTOK/);
    });

    it("Discover-only sets discover true and every other channel explicitly false", () => {
      expect(dg(["DISCOVER"]).demand_gen_ad_group_settings).toEqual({
        channel_controls: {
          selected_channels: {
            discover: true,
            gmail: false,
            display: false,
            youtube_in_feed: false,
            youtube_in_stream: false,
            youtube_shorts: false,
          },
        },
      });
    });

    it("maps several channels", () => {
      const sel = dg(["DISCOVER", "YOUTUBE_IN_STREAM", "GMAIL"])
        .demand_gen_ad_group_settings!.channel_controls.selected_channels;
      expect(sel).toMatchObject({ discover: true, youtube_in_stream: true, gmail: true,
        youtube_shorts: false, youtube_in_feed: false, display: false });
    });

    it("refuses demand_gen_channels on a Search ad group", () => {
      expect(() =>
        buildAdGroupCreatePayload({
          customer_id_clean: "1234567890",
          name: "AG1",
          campaign_id: "555",
          demand_gen_channels: ["DISCOVER"],
        }),
      ).toThrow(/Demand Gen/);
    });

    it("Search payload carries no demand_gen_ad_group_settings", () => {
      const p = buildAdGroupCreatePayload({ customer_id_clean: "1", name: "AG1", campaign_id: "5" });
      expect(p.demand_gen_ad_group_settings).toBeUndefined();
    });
  });
});
