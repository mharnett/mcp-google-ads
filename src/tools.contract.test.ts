import { describe, it, expect } from "vitest";
import { tools } from "./tools.js";

describe("Tool Schema Contract", () => {
  // Expected tool names - if this list changes, the test fails
  const EXPECTED_TOOLS = [
    "google_ads_get_client_context",
    "google_ads_list_campaigns",
    "google_ads_list_ad_groups",
    "google_ads_get_campaign_tracking",
    "google_ads_list_pending_changes",
    "google_ads_validate_ad",
    "google_ads_create_campaign",
    "google_ads_create_ad_group",
    "google_ads_create_responsive_search_ad",
    "google_ads_create_keywords",
    "google_ads_enable_items",
    "google_ads_pause_items",
    "google_ads_remove_items",
    "google_ads_apply_label",
    "google_ads_create_shared_set",
    "google_ads_link_shared_set",
    "google_ads_unlink_shared_set",
    "google_ads_add_shared_negatives",
    "google_ads_remove_shared_negatives",
    "google_ads_set_ad_group_location_targeting",
    "google_ads_set_campaign_location_targeting",
    "google_ads_remove_campaign_locations",
    "google_ads_add_campaign_negatives",
    "google_ads_remove_campaign_negatives",
    "google_ads_add_adgroup_negatives",
    "google_ads_remove_adgroup_negatives",
    "google_ads_pause_keywords",
    "google_ads_enable_keywords",
    "google_ads_update_campaign_tracking",
    "google_ads_keyword_performance",
    "google_ads_keyword_performance_by_conversion",
    "google_ads_search_term_report",
    "google_ads_search_term_report_by_conversion",
    "google_ads_ad_performance",
    "google_ads_ad_performance_by_conversion",
    "google_ads_list_conversion_actions",
    "google_ads_search_term_insights",
    "google_ads_search_term_insight_terms",
    "google_ads_update_campaign_budget",
    "google_ads_update_campaign_bidding",
    "google_ads_update_campaign_selective_optimization",
    "google_ads_detach_portfolio_bid_strategy",
    "google_ads_update_ad_asset_automation",
    "google_ads_get_campaign_diagnostics",
    "google_ads_get_ad_strength",
    "google_ads_gaql_query",
    "google_ads_update_asset_urls",
    "google_ads_create_sitelink",
    "google_ads_replace_sitelink_url",
    "google_ads_pause_asset_links",
    "google_ads_enable_asset_links",
    "google_ads_keyword_volume",
    "google_ads_create_demand_gen_multi_asset_ad",
    "google_ads_create_demand_gen_video_responsive_ad",
    "google_ads_update_demand_gen_multi_asset_ad",
    "google_ads_update_video_ad_videos",
    "google_ads_create_page_feed",
    "google_ads_create_image_asset",
    "google_ads_create_lead_form_asset",
    "google_ads_create_experiment",
    "google_ads_list_experiments",
    "google_ads_get_experiment",
    "google_ads_schedule_experiment",
    "google_ads_end_experiment",
    "google_ads_promote_experiment",
    "google_ads_remove_experiment",
    "google_ads_update_campaign_ad_urls",
    "google_ads_update_ad_final_urls",
    "google_ads_update_responsive_search_ad_text",
    "google_ads_rename_ad_group",
    "google_ads_rename_campaign",
    "google_ads_link_asset_to_campaign",
    "google_ads_link_asset_to_ad_group",
    "google_ads_create_callout",
    "google_ads_create_structured_snippet",
    "google_ads_link_asset_to_customer",
    "google_ads_attach_user_list_audience",
    "google_ads_create_and_attach_audience_bundle",
    "google_ads_update_campaign_ad_rotation",
    "google_ads_update_campaign_geo_target_type",
    "google_ads_update_campaign_end_date",
    "google_ads_update_campaign_network_settings",
    "google_ads_update_campaign_audience_mode",
    "google_ads_attach_campaign_user_list",
    "google_ads_update_recommendation_subscriptions",
    "google_ads_set_campaign_languages",
    "google_ads_add_youtube_channel_exclusions",
    "google_ads_add_ad_group_targeting",
    "google_ads_create_custom_audience",
    "google_ads_create_lookalike_user_list",
    "google_ads_update_video_inventory",
    "google_ads_revert_change",
  ];

  it("exports the expected number of tools", () => {
    expect(tools).toHaveLength(EXPECTED_TOOLS.length);
  });

  it("exports all expected tool names", () => {
    const names = tools.map(t => t.name);
    expect(names).toEqual(EXPECTED_TOOLS);
  });

  it("all tools have google_ads_ prefix", () => {
    for (const tool of tools) {
      expect(tool.name).toMatch(/^google_ads_/);
    }
  });

  it("all tools have a description", () => {
    for (const tool of tools) {
      expect(tool.description).toBeTruthy();
      expect(tool.description!.length).toBeGreaterThan(10);
    }
  });

  it("all tools have valid inputSchema", () => {
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema).toHaveProperty("properties");
    }
  });

  it("all required fields exist in properties with a declared type", () => {
    // Previously used expect.anything() which accepted `{}` (a property with
    // no type/description). Tighten to require the property to be a non-null
    // object with a JSON-schema `type` (or `oneOf`/`anyOf`/`enum`/`$ref`).
    for (const tool of tools) {
      const schema = tool.inputSchema as any;
      if (!schema.required) continue;
      for (const field of schema.required) {
        const prop = schema.properties?.[field];
        expect(prop, `${tool.name}.${field} missing from properties`).toBeDefined();
        expect(typeof prop, `${tool.name}.${field} property entry must be an object`).toBe("object");
        expect(prop).not.toBeNull();
        const hasShape =
          typeof prop.type === "string" ||
          Array.isArray(prop.type) ||
          Array.isArray(prop.oneOf) ||
          Array.isArray(prop.anyOf) ||
          Array.isArray(prop.enum) ||
          typeof prop.$ref === "string";
        expect(hasShape, `${tool.name}.${field} property entry must declare a type/enum/$ref, got ${JSON.stringify(prop)}`).toBe(true);
      }
    }
  });

  it("no tool has empty properties", () => {
    for (const tool of tools) {
      const props = (tool.inputSchema as any).properties;
      expect(Object.keys(props).length).toBeGreaterThan(0);
    }
  });

  // Specific contract checks for critical tools
  describe("critical tool schemas", () => {
    it("create_campaign requires name and daily_budget", () => {
      const tool = tools.find(t => t.name === "google_ads_create_campaign");
      expect((tool!.inputSchema as any).required).toContain("name");
      expect((tool!.inputSchema as any).required).toContain("daily_budget");
    });

    it("create_campaign accepts channel_type, bidding_strategy, target_cpa, geo_target_ids, language_id, start_date, end_date", () => {
      const tool = tools.find(t => t.name === "google_ads_create_campaign");
      const props = (tool!.inputSchema as any).properties;
      expect(props.channel_type?.enum).toEqual(["SEARCH", "DEMAND_GEN"]);
      expect(props.bidding_strategy?.enum).toEqual([
        "MANUAL_CPC",
        "MAXIMIZE_CLICKS",
        "MAXIMIZE_CONVERSIONS",
        "TARGET_CPA",
      ]);
      expect(props.target_cpa?.type).toBe("number");
      expect(props.target_cpc_cap?.type).toBe("number");
      expect(props.geo_target_ids?.type).toBe("array");
      expect(props.language_id?.type).toBe("string");
      expect(props.start_date?.type).toBe("string");
      expect(props.end_date?.type).toBe("string");
    });

    it("create_demand_gen_multi_asset_ad has the required DG ad schema", () => {
      const tool = tools.find(t => t.name === "google_ads_create_demand_gen_multi_asset_ad");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      // Required fields: ad_group_id, final_urls, business_name, call_to_action, headlines, descriptions
      expect(schema.required).toContain("ad_group_id");
      expect(schema.required).toContain("final_urls");
      expect(schema.required).toContain("business_name");
      expect(schema.required).toContain("call_to_action");
      expect(schema.required).toContain("headlines");
      expect(schema.required).toContain("descriptions");

      // marketing_image_asset_ids is a settable array but NOT required: a
      // square image alone satisfies the API (landscape OR square required).
      expect(schema.properties.marketing_image_asset_ids?.type).toBe("array");
      expect(schema.required).not.toContain("marketing_image_asset_ids");

      // Optional arrays
      expect(schema.properties.square_marketing_image_asset_ids?.type).toBe("array");
      expect(schema.properties.portrait_marketing_image_asset_ids?.type).toBe("array");
      expect(schema.properties.logo_image_asset_ids?.type).toBe("array");
      // Multi-asset ads have no long_headlines API field (that is Demand Gen
      // video): the create refuses them, so the schema must not offer them.
      expect(schema.properties.long_headlines).toBeUndefined();
      expect(tool!.description).not.toMatch(/long_headlines/);
      expect(schema.properties.labels?.type).toBe("array");

      // Multi-asset ads have no video field: video_asset_ids was silently
      // dropped on the wire, so it is refused and not offered here. Videos go
      // through google_ads_create_demand_gen_video_responsive_ad.
      expect(schema.properties.video_asset_ids).toBeUndefined();
      expect(schema.required).not.toContain("video_asset_ids");
    });

    it("update_demand_gen_multi_asset_ad requires the target ad and gates copy fields", () => {
      const tool = tools.find(t => t.name === "google_ads_update_demand_gen_multi_asset_ad");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      // Must identify which ad to update.
      expect(schema.required).toContain("customer_id");
      expect(schema.required).toContain("ad_resource_name");
      // Editable copy fields are optional (omit to leave unchanged).
      expect(schema.properties.headlines?.type).toBe("array");
      // Multi-asset ads have no long_headlines API field (that is Demand Gen
      // video), so the tool must not advertise one.
      expect(schema.properties.long_headlines).toBeUndefined();
      expect(schema.properties.descriptions?.type).toBe("array");
      expect(schema.required).not.toContain("headlines");
      expect(schema.required).not.toContain("descriptions");
    });

    it("create_callout requires callout_text", () => {
      const tool = tools.find(t => t.name === "google_ads_create_callout");
      expect(tool).toBeDefined();
      expect((tool!.inputSchema as any).required).toEqual(["callout_text"]);
    });

    it("create_structured_snippet requires header + values, header is the fixed Google enum", () => {
      const tool = tools.find(t => t.name === "google_ads_create_structured_snippet");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.required).toContain("header");
      expect(schema.required).toContain("values");
      expect(schema.properties.header?.enum).toContain("Types");
      expect(schema.properties.header?.enum).toContain("Service catalog");
      expect(schema.properties.values?.type).toBe("array");
    });

    it("link_asset_to_customer requires asset_id + field_type, no campaign_ids (account-level)", () => {
      // Distinguishes this from link_asset_to_campaign: the whole point of a
      // customer-level link is that it applies without naming any campaign.
      const tool = tools.find(t => t.name === "google_ads_link_asset_to_customer");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.required).toEqual(["asset_id", "field_type"]);
      expect(schema.properties).not.toHaveProperty("campaign_ids");
      expect(schema.properties.field_type?.enum).toEqual(["SITELINK", "CALLOUT", "STRUCTURED_SNIPPET"]);
    });

    it("enable_asset_links takes resource_names, previews by default and gates lead forms", () => {
      const tool = tools.find(t => t.name === "google_ads_enable_asset_links");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toEqual(["resource_names"]);
      expect(schema.properties.resource_names?.type).toBe("array");
      expect(schema.properties.resource_names?.items?.type).toBe("string");
      expect(schema.properties.confirm?.type).toBe("boolean");
      expect(schema.properties.customer_id?.type).toBe("string");
      expect(schema.properties.explicit_lead_form_request?.type).toBe("boolean");
      expect(schema.properties.explicit_lead_form_request.description).toMatch(/explicitly asked/i);
      // The description must name every link shape it accepts, the PAUSED
      // staging it undoes, the dry-run default and the parent label.
      expect(tool!.description).toMatch(/campaignAssets/);
      expect(tool!.description).toMatch(/adGroupAssets/);
      expect(tool!.description).toMatch(/customerAssets/);
      expect(tool!.description).toMatch(/PAUSED/);
      expect(tool!.description).toMatch(/DRY-RUN BY DEFAULT/);
      expect(tool!.description).toMatch(/claude-MM-DD-YY/);
    });

    it.each([
      "google_ads_link_asset_to_campaign",
      "google_ads_link_asset_to_ad_group",
      "google_ads_link_asset_to_customer",
    ])("%s says links are created PAUSED and names the enable tool", (name) => {
      const tool = tools.find(t => t.name === name);
      expect(tool).toBeDefined();
      expect(tool!.description).toMatch(/created PAUSED/);
      expect(tool!.description).toMatch(/google_ads_enable_asset_links/);
    });

    it.each([
      ["google_ads_link_asset_to_campaign", /campaign it linked/],
      ["google_ads_link_asset_to_ad_group", /ad group it linked/],
      ["google_ads_pause_asset_links", /campaign or ad group of each paused link/],
    ])("%s says it labels the link's parent claude-MM-DD-YY", (name, parent) => {
      const tool = tools.find(t => t.name === name);
      expect(tool!.description).toMatch(/claude-MM-DD-YY/);
      expect(tool!.description).toMatch(parent);
    });

    it("link_asset_to_customer says an account-level link has nothing to label", () => {
      const tool = tools.find(t => t.name === "google_ads_link_asset_to_customer");
      expect(tool!.description).toMatch(/audit_label: null/);
    });

    it("link_asset_to_ad_group says an existing PAUSED link is skipped and reported, and audit_label is the ad group label", () => {
      const tool = tools.find(t => t.name === "google_ads_link_asset_to_ad_group")!;
      expect(tool.description).toMatch(/ENABLED or PAUSED/);
      expect(tool.description).not.toMatch(/ad-group-asset-link/);
      expect((tool.inputSchema as any).properties.audit_label.description).toMatch(/each ad group/);
    });

    it("link_asset_to_campaign says it reads first and skips an existing ENABLED or PAUSED link", () => {
      const tool = tools.find(t => t.name === "google_ads_link_asset_to_campaign")!;
      expect(tool.description).toMatch(/Reads each campaign first/);
      expect(tool.description).toMatch(/ENABLED or PAUSED/);
      expect(tool.description).toMatch(/existing_link_status/);
    });

    it("pause_asset_links points at enable_asset_links as its inverse", () => {
      const tool = tools.find(t => t.name === "google_ads_pause_asset_links");
      expect(tool!.description).toMatch(/google_ads_enable_asset_links/);
    });

    it("link_asset_to_campaign field_type enum includes LEAD_FORM", () => {
      // LeadFormAsset attaches to campaigns via CampaignAsset with
      // field_type=LEAD_FORM. Regression test for the v1.4.6 enum widening.
      const tool = tools.find(t => t.name === "google_ads_link_asset_to_campaign");
      expect(tool).toBeDefined();
      const props = (tool!.inputSchema as any).properties;
      expect(props.field_type?.enum).toContain("LEAD_FORM");
    });

    it("create_lead_form_asset requires the core lead form fields", () => {
      const tool = tools.find(t => t.name === "google_ads_create_lead_form_asset");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      const required = schema.required as string[];
      for (const f of [
        "name",
        "business_name",
        "call_to_action",
        "headline",
        "description",
        "privacy_policy_url",
        "post_submit_call_to_action",
        "fields",
      ]) {
        expect(required).toContain(f);
      }
      expect(schema.properties.call_to_action?.enum).toContain("DOWNLOAD");
      expect(schema.properties.post_submit_call_to_action?.enum).toContain("VISIT_SITE");
      expect(schema.properties.fields?.items?.enum).toContain("WORK_EMAIL");
      expect(schema.properties.fields?.items?.enum).toContain("FIRST_NAME");
      expect(schema.properties.fields?.items?.enum).toContain("LAST_NAME");
      expect(schema.properties.qualifying_questions?.items?.properties?.type?.enum).toContain("COMPANY_SIZE");
      expect(schema.properties.custom_questions?.items?.required).toEqual(["text"]);
      expect(schema.properties.webhook?.required).toEqual(["url", "google_secret"]);
      expect(schema.properties.validate_only?.type).toBe("boolean");
    });

    it("create_image_asset requires name and accepts file_path or base64_data", () => {
      const tool = tools.find(t => t.name === "google_ads_create_image_asset");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.required).toContain("name");
      expect(schema.properties.file_path?.type).toBe("string");
      expect(schema.properties.base64_data?.type).toBe("string");
      expect(schema.properties.name?.type).toBe("string");
    });

    it("create_ad_group accepts type SEARCH_STANDARD | DEMAND_GEN_MULTI_ASSET_AD_GROUP", () => {
      const tool = tools.find(t => t.name === "google_ads_create_ad_group");
      const props = (tool!.inputSchema as any).properties;
      expect(props.type?.enum).toEqual([
        "SEARCH_STANDARD",
        "DEMAND_GEN_MULTI_ASSET_AD_GROUP",
      ]);
    });

    it("keyword_performance requires date range", () => {
      const tool = tools.find(t => t.name === "google_ads_keyword_performance");
      expect((tool!.inputSchema as any).required).toContain("start_date");
      expect((tool!.inputSchema as any).required).toContain("end_date");
    });

    it("gaql_query requires query", () => {
      const tool = tools.find(t => t.name === "google_ads_gaql_query");
      expect((tool!.inputSchema as any).required).toContain("query");
    });

    it("remove_items has confirm field (dry-run default)", () => {
      const tool = tools.find(t => t.name === "google_ads_remove_items");
      expect(tool).toBeDefined();
      const props = (tool!.inputSchema as any).properties;
      expect(props).toHaveProperty("confirm");
      expect(props.confirm.type).toBe("boolean");
    });

    it("remove_items description warns about irreversibility + dry-run", () => {
      const tool = tools.find(t => t.name === "google_ads_remove_items");
      expect(tool!.description).toMatch(/IRREVERSIBLE|irreversible/);
      expect(tool!.description!.toLowerCase()).toContain("dry");
      expect(tool!.description!.toLowerCase()).toContain("confirm");
    });

    it("remove_items supports all three resource types", () => {
      const tool = tools.find(t => t.name === "google_ads_remove_items");
      const props = (tool!.inputSchema as any).properties;
      expect(props).toHaveProperty("campaign_ids");
      expect(props).toHaveProperty("ad_group_ids");
      expect(props).toHaveProperty("ad_ids");
    });

    it("apply_label requires label", () => {
      const tool = tools.find(t => t.name === "google_ads_apply_label");
      expect(tool).toBeDefined();
      expect((tool!.inputSchema as any).required).toContain("label");
    });

    it("apply_label supports all four resource types", () => {
      const tool = tools.find(t => t.name === "google_ads_apply_label");
      const props = (tool!.inputSchema as any).properties;
      expect(props).toHaveProperty("campaign_ids");
      expect(props).toHaveProperty("ad_group_ids");
      expect(props).toHaveProperty("ad_ids");
      expect(props).toHaveProperty("criterion_resource_names");
    });

    it("pause_keywords accepts optional custom labels", () => {
      const tool = tools.find(t => t.name === "google_ads_pause_keywords");
      const schema = tool!.inputSchema as any;
      expect(schema.properties).toHaveProperty("labels");
      expect(schema.required).not.toContain("labels");
    });

    it("attach_user_list_audience requires ad_group_ids and user_list_id, defaults to OBSERVATION, dry-run by default", () => {
      const tool = tools.find(t => t.name === "google_ads_attach_user_list_audience");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.required).toContain("ad_group_ids");
      expect(schema.required).toContain("user_list_id");
      expect(schema.properties.mode?.enum).toEqual(["OBSERVATION", "TARGETING"]);
      expect(schema.properties.confirm?.type).toBe("boolean");
      expect(tool!.description!.toLowerCase()).toContain("observation");
      expect(tool!.description!.toLowerCase()).toContain("dry-run");
    });

    it("update_campaign_audience_mode requires campaign_ids and mode, takes expected_old, dry-run by default", () => {
      const tool = tools.find(t => t.name === "google_ads_update_campaign_audience_mode");
      const schema = tool!.inputSchema as any;
      expect(schema.required).toEqual(["campaign_ids", "mode"]);
      expect(schema.properties.mode?.enum).toEqual(["OBSERVATION", "TARGETING"]);
      expect(schema.properties.expected_old?.enum).toEqual(["OBSERVATION", "TARGETING", "NOT_SET"]);
      expect(schema.properties.confirm?.type).toBe("boolean");
      expect(tool!.description!.toLowerCase()).toContain("dry-run");
    });

    it("attach_campaign_user_list requires campaign_ids and user_list_id, takes negative, dry-run by default", () => {
      const tool = tools.find(t => t.name === "google_ads_attach_campaign_user_list");
      const schema = tool!.inputSchema as any;
      expect(schema.required).toEqual(["campaign_ids", "user_list_id"]);
      expect(schema.properties.negative?.type).toBe("boolean");
      expect(schema.properties.accept_restricted_delivery?.type).toBe("boolean");
      expect(schema.properties.confirm?.type).toBe("boolean");
      expect(tool!.description!.toLowerCase()).toContain("dry-run");
    });

    it("create_and_attach_audience_bundle says the audience restricts delivery when optimized targeting is off", () => {
      const { description } = tools.find(t => t.name === "google_ads_create_and_attach_audience_bundle")!;
      expect(description).toMatch(/optimized targeting off, the ad group serves only to the attached audience/);
      expect(description).toMatch(/optimized targeting on, .*signal.*beyond it/);
      expect(description).not.toMatch(/observation-equivalent|without restricting delivery/);
    });

    it("create_and_attach_audience_bundle requires ad_group_ids, supports both create and existing-audience flows, dry-run by default", () => {
      const tool = tools.find(t => t.name === "google_ads_create_and_attach_audience_bundle");
      expect(tool).toBeDefined();
      const schema = tool!.inputSchema as any;
      expect(schema.required).toContain("ad_group_ids");
      // name and user_list_ids are conditionally required (only when creating);
      // not in the JSON-schema required list because existing_audience_id can substitute.
      expect(schema.required).not.toContain("name");
      expect(schema.required).not.toContain("user_list_ids");
      expect(schema.properties.user_list_ids?.type).toBe("array");
      expect(schema.properties.ad_group_ids?.type).toBe("array");
      expect(schema.properties.existing_audience_id?.type).toBe("string");
      expect(schema.properties.confirm?.type).toBe("boolean");
      expect(tool!.description!.toLowerCase()).toContain("demand gen");
      expect(tool!.description!.toLowerCase()).toContain("dry-run");
      expect(tool!.description!.toLowerCase()).toContain("existing");
    });
  });
  describe("truncation contract for array-returning tools", () => {
    const ARRAY_TOOLS = [
      "google_ads_list_campaigns",
      "google_ads_list_ad_groups",
      "google_ads_keyword_performance",
      "google_ads_keyword_performance_by_conversion",
      "google_ads_search_term_report",
      "google_ads_search_term_report_by_conversion",
      "google_ads_ad_performance",
      "google_ads_ad_performance_by_conversion",
      "google_ads_list_conversion_actions",
      "google_ads_search_term_insight_terms",
      "google_ads_get_campaign_diagnostics",
      "google_ads_get_ad_strength",
      "google_ads_gaql_query",
    ];

    it("every array-returning tool documents the truncated wrapper shape", () => {
      for (const name of ARRAY_TOOLS) {
        const tool = tools.find((t) => t.name === name);
        expect(tool, name).toBeDefined();
        const d = tool!.description!;
        expect(d, name).toMatch(/truncated: true/);
        expect(d, name).toMatch(/original_count/);
        expect(d, name).toMatch(/returned_count/);
        expect(d, name).toMatch(/partial/i);
      }
    });

    it("gaql_query says a truncated result is partial and the query should be narrowed", () => {
      const d = tools.find((t) => t.name === "google_ads_gaql_query")!.description!;
      expect(d).toMatch(/partial/i);
      expect(d).toMatch(/narrow/i);
    });
  });
});
