import { describe, it, expect } from "vitest";
import { buildCampaignCreatePayload } from "./campaignBuilder.js";
import { enums } from "google-ads-api";

describe("buildCampaignCreatePayload — back-compat gate", () => {
  it("existing call signature {name, budget} produces identical SEARCH + manual_cpc campaign as before", () => {
    const plan = buildCampaignCreatePayload({
      name: "Test Campaign",
      budget_amount_micros: 10_000_000,
    });

    // Budget payload shape — always dedicated (explicitly_shared: false)
    // to stay compatible with auto-bidding strategies.
    expect(plan.budget).toEqual({
      name: "Test Campaign Budget",
      amount_micros: 10_000_000,
      delivery_method: enums.BudgetDeliveryMethod.STANDARD,
      explicitly_shared: false,
    });

    // Campaign payload shape — status paused, SEARCH channel, manual_cpc
    expect(plan.campaign.name).toBe("Test Campaign");
    expect(plan.campaign.status).toBe(enums.CampaignStatus.PAUSED);
    expect(plan.campaign.advertising_channel_type).toBe(enums.AdvertisingChannelType.SEARCH);
    expect(plan.campaign.manual_cpc).toEqual({});
    // EuPoliticalAdvertisingStatus.DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING = 3
    // Required for new campaigns; must be non-zero (proto3 strips default/0 values)
    expect(plan.campaign.contains_eu_political_advertising).toBe(3);
    // No extra bidding strategy fields
    expect((plan.campaign as any).maximize_conversions).toBeUndefined();
    expect((plan.campaign as any).target_cpa).toBeUndefined();
    expect((plan.campaign as any).target_spend).toBeUndefined();

    // No criteria (no geo / language targeting supplied)
    expect(plan.criteria).toEqual([]);
    // No start/end date
    expect(plan.campaign.start_date_time).toBeUndefined();
    expect(plan.campaign.end_date_time).toBeUndefined();
  });
});

describe("buildCampaignCreatePayload — budget is dedicated (not shared)", () => {
  it("emits explicitly_shared: false on the budget so auto-bidding strategies work", () => {
    // Google Ads API defaults explicitly_shared to true when omitted, which
    // makes MAXIMIZE_CONVERSIONS / TARGET_CPA reject with 'Bidding strategy
    // type is incompatible with shared budget'. Every campaign we create has
    // a 1:1 dedicated budget, so this field must always be false.
    const plan = buildCampaignCreatePayload({
      name: "Dedicated Budget Test",
      budget_amount_micros: 10_000_000,
      channel_type: "DEMAND_GEN",
      bidding_strategy: "MAXIMIZE_CONVERSIONS",
    });
    expect(plan.budget.explicitly_shared).toBe(false);
  });
});

describe("buildCampaignCreatePayload — DEMAND_GEN channel", () => {
  it("sets demand_gen_campaign_settings.upgraded_targeting = false", () => {
    // Google defaults upgraded_targeting to TRUE, which routes location/language
    // targeting to the AD GROUP. Every campaign-level geo write then fails with a
    // masked `request_error: UNKNOWN` on operations.create.location, and the flag
    // is IMMUTABLE after creation — the campaign can only be rebuilt, never fixed.
    //
    // That is the exact configuration behind the 2026-07-16 client geo leak:
    // $37,187 of $42,044 (88.4%) spent in countries the campaigns never targeted,
    // reporting a plausible $137 CPA throughout. Reproduced 2026-08-13 building the
    // Q3 retargeting flight — the campaign had to be removed.
    const plan = buildCampaignCreatePayload({
      name: "DG Upgraded Targeting",
      budget_amount_micros: 5_000_000,
      channel_type: "DEMAND_GEN",
    });

    expect(plan.campaign.demand_gen_campaign_settings).toEqual({
      upgraded_targeting: false,
    });
  });

  it("SEARCH campaigns do not carry demand_gen_campaign_settings", () => {
    const plan = buildCampaignCreatePayload({
      name: "Search Campaign",
      budget_amount_micros: 5_000_000,
    });

    expect(plan.campaign.demand_gen_campaign_settings).toBeUndefined();
  });

  it("MAXIMIZE_CLICKS maps to target_spend; target_cpc_cap (dollars) becomes cpc_bid_ceiling_micros", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG Max Clicks",
      budget_amount_micros: 5_000_000,
      channel_type: "DEMAND_GEN",
      bidding_strategy: "MAXIMIZE_CLICKS",
      target_cpc_cap: 2.5,
    });

    expect(plan.campaign.target_spend).toEqual({ cpc_bid_ceiling_micros: 2_500_000 });
    expect(plan.campaign.manual_cpc).toBeUndefined();
    expect(plan.campaign.maximize_conversions).toBeUndefined();
  });

  it("TARGET_CPA sets target_cpa_micros from dollars", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG Target CPA",
      budget_amount_micros: 5_000_000,
      channel_type: "DEMAND_GEN",
      bidding_strategy: "TARGET_CPA",
      target_cpa: 25,
    });

    expect(plan.campaign.target_cpa).toEqual({ target_cpa_micros: 25_000_000 });
    expect(plan.campaign.manual_cpc).toBeUndefined();
    expect(plan.campaign.maximize_conversions).toBeUndefined();
  });

  it("emits one LOCATION criterion per geo_target_id and one LANGUAGE criterion (defaulting to 1000)", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG Geo",
      budget_amount_micros: 1_000_000,
      channel_type: "DEMAND_GEN",
      geo_target_ids: ["21134", "21141"],
    });

    expect(plan.criteria).toEqual([
      { location: { geo_target_constant: "geoTargetConstants/21134" } },
      { location: { geo_target_constant: "geoTargetConstants/21141" } },
      { language: { language_constant: "languageConstants/1000" } },
    ]);
  });

  it("maps start_date and end_date (YYYY-MM-DD) to the v24 start_date_time and end_date_time fields", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG scheduled",
      budget_amount_micros: 1_000_000,
      channel_type: "DEMAND_GEN",
      start_date: "2026-05-01",
      end_date: "2026-06-30",
    });

    expect(plan.campaign.start_date_time).toBe("2026-05-01 00:00:00");
    expect(plan.campaign.end_date_time).toBe("2026-06-30 23:59:59");
    // The legacy keys do not exist on the v24 Campaign resource and are
    // dropped by the encoder, so they must not be emitted.
    expect(plan.campaign).not.toHaveProperty("start_date");
    expect(plan.campaign).not.toHaveProperty("end_date");
  });

  it("TARGET_CPA without target_cpa throws a clear error", () => {
    expect(() =>
      buildCampaignCreatePayload({
        name: "X",
        budget_amount_micros: 1_000_000,
        channel_type: "DEMAND_GEN",
        bidding_strategy: "TARGET_CPA",
      })
    ).toThrow(/target_cpa/);
  });

  it("channel_type=DEMAND_GEN defaults bidding to MAXIMIZE_CONVERSIONS (no target_cpa)", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG Campaign",
      budget_amount_micros: 20_000_000,
      channel_type: "DEMAND_GEN",
    });

    expect(plan.campaign.advertising_channel_type).toBe(enums.AdvertisingChannelType.DEMAND_GEN);
    expect(plan.campaign.maximize_conversions).toEqual({});
    expect(plan.campaign.manual_cpc).toBeUndefined();
  });

  it("DEMAND_GEN never sends target_content_network (Google refuses it on create)", () => {
    // 2026-12-08: Google refuses ANY target_content_network on a Demand Gen
    // campaign create with context_error OPERATION_NOT_PERMITTED_FOR_CONTEXT
    // (validate_only, false included). The other three flags are accepted.
    // Demand Gen placements are set per ad group (channel_controls).
    // audience_setting.use_audience_grouped=true is required for all DG campaigns.
    const plan = buildCampaignCreatePayload({
      name: "DG Campaign",
      budget_amount_micros: 20_000_000,
      channel_type: "DEMAND_GEN",
    });

    expect(plan.campaign.network_settings).not.toHaveProperty("target_content_network");
    expect(plan.campaign.network_settings).toEqual({
      target_google_search: true,
      target_search_network: false,
      target_partner_search_network: false,
    });
    expect(plan.campaign.audience_setting).toEqual({ use_audience_grouped: true });
  });

  it("SEARCH sets network_settings explicitly: Google Search only, partners and Display OFF", () => {
    const plan = buildCampaignCreatePayload({
      name: "Search Campaign",
      budget_amount_micros: 10_000_000,
    });
    expect(plan.campaign.network_settings).toEqual({
      target_google_search: true,
      target_search_network: false,
      target_content_network: false,
      target_partner_search_network: false,
    });
  });
});

describe("buildCampaignCreatePayload — geo_target_type_setting always PRESENCE", () => {
  // Google Ads API defaults geo_target_type_setting.positive_geo_target_type to
  // PRESENCE_OR_INTEREST when omitted, which serves ads worldwide to anyone
  // "interested in" the targeted location regardless of correct geo_target_ids.
  // Caught 3x in production (2026-07-20, 2026-07-31, 2026-08-01) via next-day
  // geo_sweep monitoring, never at creation time — this must always be PRESENCE.
  it("sets positive_geo_target_type=PRESENCE on a SEARCH campaign with geo targeting", () => {
    const plan = buildCampaignCreatePayload({
      name: "Search Geo",
      budget_amount_micros: 10_000_000,
      geo_target_ids: ["2840"],
    });
    expect(plan.campaign.geo_target_type_setting).toEqual({
      positive_geo_target_type: enums.PositiveGeoTargetType.PRESENCE,
    });
  });

  it("sets positive_geo_target_type=PRESENCE on a DEMAND_GEN campaign with geo targeting", () => {
    const plan = buildCampaignCreatePayload({
      name: "DG Geo",
      budget_amount_micros: 10_000_000,
      channel_type: "DEMAND_GEN",
      geo_target_ids: ["21134"],
    });
    expect(plan.campaign.geo_target_type_setting).toEqual({
      positive_geo_target_type: enums.PositiveGeoTargetType.PRESENCE,
    });
  });

  it("sets positive_geo_target_type=PRESENCE even when no geo_target_ids are provided (back-compat call)", () => {
    const plan = buildCampaignCreatePayload({
      name: "Test Campaign",
      budget_amount_micros: 10_000_000,
    });
    expect(plan.campaign.geo_target_type_setting).toEqual({
      positive_geo_target_type: enums.PositiveGeoTargetType.PRESENCE,
    });
  });
});

// Lead form rule (2026-10-07). Lives beside the network_settings defaults in
// campaignBuilder.ts: a Google-hosted lead form is never created or attached
// unless the user explicitly asked for one. Origin: a client, a lead form
// on 22 Search campaigns from 10 July, 555 junk submits, none imported.
import {
  LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST,
  assertLeadFormExplicitlyRequested,
  isLeadFormFieldType,
} from "./campaignBuilder.js";

describe("lead form rule — never unless explicitly requested", () => {
  it("is on", () => {
    expect(LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST).toBe(true);
  });

  it("refuses when the explicit flag is missing", () => {
    expect(() => assertLeadFormExplicitlyRequested({}, "google_ads_create_lead_form_asset")).toThrow(
      /explicit_lead_form_request/
    );
  });

  it("refuses truthy values that are not literally true", () => {
    for (const v of ["true", 1, "yes", {}]) {
      expect(() => assertLeadFormExplicitlyRequested({ explicit_lead_form_request: v }, "x")).toThrow();
    }
  });

  it("allows only explicit_lead_form_request === true", () => {
    expect(() => assertLeadFormExplicitlyRequested({ explicit_lead_form_request: true }, "x")).not.toThrow();
  });

  it("recognises LEAD_FORM field types case-insensitively and nothing else", () => {
    expect(isLeadFormFieldType("LEAD_FORM")).toBe(true);
    expect(isLeadFormFieldType("lead_form")).toBe(true);
    expect(isLeadFormFieldType("SITELINK")).toBe(false);
    expect(isLeadFormFieldType(undefined)).toBe(false);
  });
});
