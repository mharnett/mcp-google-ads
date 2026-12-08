import { enums } from "google-ads-api";

/**
 * Pure builders for campaign creation. Produces the raw operation payloads
 * that would be submitted via customer.campaigns.create / campaignBudgets.create
 * / campaignCriteria.create. Kept as pure functions so they can be unit tested
 * without needing a live Google Ads API client.
 *
 * Note: we return the payloads, not the operations, so callers can still use
 * typed create(...) paths. For criteria, we return an array that may be empty.
 */

export type ChannelType = "SEARCH" | "DEMAND_GEN";
export type BiddingStrategy = "MANUAL_CPC" | "MAXIMIZE_CLICKS" | "MAXIMIZE_CONVERSIONS" | "TARGET_CPA";

export interface CampaignCreateInput {
  name: string;
  budget_amount_micros: number;
  channel_type?: ChannelType;
  bidding_strategy?: BiddingStrategy;
  target_cpa?: number;         // dollars
  target_cpc_cap?: number;     // dollars, optional cap for MAXIMIZE_CLICKS
  geo_target_ids?: string[];
  language_id?: string;        // default "1000" (English)
  start_date?: string;         // YYYY-MM-DD
  end_date?: string;           // YYYY-MM-DD
  /** Send the create with validate_only: Google checks it, nothing is created.
   *  Not used by the builder; read by createCampaign. */
  validate_only?: boolean;
}

export interface CampaignCreatePayload {
  budget: Record<string, any>;
  campaign: Record<string, any>;
  /** Campaign-criterion payloads. `campaign` resource name is applied later
   *  (after the campaign exists). Here the shape is pre-resolution. */
  criteria: Array<Record<string, any>>;
}

/**
 * Build the operation payloads for a campaign creation. Does NOT attach
 * resource_name references that only exist post-budget-create; the caller
 * still has to call the budget first, then interpolate.
 *
 * Back-compat: calling with just {name, budget_amount_micros} produces the
 * exact same SEARCH + manual_cpc + no-criteria shape as v1.1.
 */
// ─── Asset policy, set alongside the network defaults above ──────────────────
// Lead forms: NEVER attach a Google-hosted lead form unless the user explicitly
// asked for one. Same family as Display Expansion and Search Partners: a
// default-on surface that buys traffic nobody signed off on.
//
// Origin 2026-10-07 (client account): an unrequested lead form sat on
// 22 Search campaigns from 10 July with no delivery to Salesforce. It logged 555
// submits in Q3, nearly all junk from AI-tool searches, inflated All conversions,
// and none were ever imported. Enforced at every lead-form entry point
// (google_ads_create_lead_form_asset, google_ads_link_asset_to_campaign with
// field_type LEAD_FORM), by a Claude Code PreToolUse hook, and by the
// quality-control lead_form_attachments audit.
export const LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST = true;

export function isLeadFormFieldType(fieldType: unknown): boolean {
  return typeof fieldType === "string" && fieldType.trim().toUpperCase() === "LEAD_FORM";
}

export function assertLeadFormExplicitlyRequested(
  args: { explicit_lead_form_request?: unknown } | undefined | null,
  toolName: string,
): void {
  if (!LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST) return;
  if (args?.explicit_lead_form_request === true) return;
  throw new Error(
    `${toolName}: lead forms are never created or attached unless the user explicitly asked for one. ` +
      "Pass explicit_lead_form_request: true only when they did. (Policy 2026-10-07: an unrequested " +
      "lead form on 22 Search campaigns produced 555 junk submits that were never imported.)"
  );
}

function requireIsoDate(value: string, field: "start_date" | "end_date"): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${field} must be YYYY-MM-DD, got "${value}"`);
  }
  return value;
}

export function buildCampaignCreatePayload(input: CampaignCreateInput): CampaignCreatePayload {
  const budget = {
    name: `${input.name} Budget`,
    amount_micros: input.budget_amount_micros,
    delivery_method: enums.BudgetDeliveryMethod.STANDARD,
    // Google Ads API defaults to explicitly_shared=true when omitted, which
    // makes auto-bidding strategies (MAXIMIZE_CONVERSIONS, TARGET_CPA, etc.)
    // reject with "Bidding strategy type is incompatible with shared budget".
    // Every MCP-created campaign has a 1:1 dedicated budget, so pin this
    // explicitly to false.
    explicitly_shared: false,
  };

  const channelType = input.channel_type ?? "SEARCH";
  const channelEnum =
    channelType === "DEMAND_GEN"
      ? enums.AdvertisingChannelType.DEMAND_GEN
      : enums.AdvertisingChannelType.SEARCH;

  // Default bidding: SEARCH → MANUAL_CPC (back-compat); DEMAND_GEN → MAXIMIZE_CONVERSIONS.
  const strategy: BiddingStrategy =
    input.bidding_strategy ?? (channelType === "DEMAND_GEN" ? "MAXIMIZE_CONVERSIONS" : "MANUAL_CPC");

  const campaign: Record<string, any> = {
    name: input.name,
    status: enums.CampaignStatus.PAUSED,
    advertising_channel_type: channelEnum,
    // EuPoliticalAdvertisingStatus enum: 3 = DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING.
    // Required for all new campaigns in API v23+. Must be a non-zero enum value
    // (proto3 strips default/zero values, so `false`/0 gets omitted and the API
    // rejects with "required field not present").
    contains_eu_political_advertising:
      enums.EuPoliticalAdvertisingStatus?.DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING ?? 3,
    // API defaults geo_target_type_setting.positive_geo_target_type to
    // PRESENCE_OR_INTEREST when omitted, which serves ads worldwide to anyone
    // "interested in" the targeted location regardless of correct geo_target_ids.
    // Always PRESENCE — caught 3x in production (2026-07-20, 07-31, 08-01) via
    // next-day monitoring because this field was never set at creation time.
    geo_target_type_setting: {
      positive_geo_target_type: enums.PositiveGeoTargetType.PRESENCE,
    },
  };

  // SEARCH sets all four flags explicitly: omitting them lets the API default
  // search partners and the Display Network ON (2026-09-18).
  // DEMAND_GEN sends no target_content_network: since 2026-12-08 Google
  // refuses it on create, `false` included, with context_error
  // OPERATION_NOT_PERMITTED_FOR_CONTEXT (confirmed with validate_only; the other
  // three flags are accepted). Demand Gen placements are set per ad group
  // (demand_gen_ad_group_settings.channel_controls).
  // audience_setting.use_audience_grouped=true is required for all DG campaigns.
  // Every channel: no lead form unless explicitly requested
  // (LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST, defined above this function).
  campaign.network_settings =
    channelType === "DEMAND_GEN"
      ? {
          target_google_search: true,
          target_search_network: false,
          target_partner_search_network: false,
        }
      : {
          target_google_search: true,
          target_search_network: false,
          target_content_network: false,
          target_partner_search_network: false,
        };
  if (channelType === "DEMAND_GEN") {
    campaign.audience_setting = { use_audience_grouped: true };
    // Lead forms are never attached by default: see LEAD_FORMS_REQUIRE_EXPLICIT_REQUEST.
    // Google defaults upgraded_targeting to TRUE, which routes location/language
    // targeting to the AD GROUP. Every campaign-level geo write then fails with a
    // masked `request_error: UNKNOWN` on operations.create.location — and the flag
    // is IMMUTABLE after creation, so a campaign built without this can only be
    // rebuilt, never repaired.
    //
    // That is the exact configuration behind the 2026-07-16 client geo leak:
    // $37,187 of $42,044 (88.4%) spent in countries the campaigns never targeted,
    // reporting a plausible $137 CPA the whole time. Reproduced 2026-08-13 while
    // building the Q3 retargeting flight — the campaign had to be removed.
    campaign.demand_gen_campaign_settings = { upgraded_targeting: false };
  }

  // Google Ads API v24 has no Campaign.start_date / end_date: the fields are
  // start_date_time / end_date_time ("yyyy-MM-dd HH:mm:ss", customer time zone,
  // 00:00:00 and 23:59:59 for whole days). The legacy keys are not an API
  // error — the protobuf encoder drops unknown keys, so the campaign silently
  // started on creation day and never ended.
  if (input.start_date) {
    campaign.start_date_time = `${requireIsoDate(input.start_date, "start_date")} 00:00:00`;
  }
  if (input.end_date) {
    campaign.end_date_time = `${requireIsoDate(input.end_date, "end_date")} 23:59:59`;
  }

  switch (strategy) {
    case "MANUAL_CPC":
      campaign.manual_cpc = {};
      break;
    case "MAXIMIZE_CONVERSIONS":
      campaign.maximize_conversions = {};
      break;
    case "TARGET_CPA": {
      if (typeof input.target_cpa !== "number") {
        throw new Error("bidding_strategy=TARGET_CPA requires target_cpa (dollars)");
      }
      campaign.target_cpa = { target_cpa_micros: Math.round(input.target_cpa * 1_000_000) };
      break;
    }
    case "MAXIMIZE_CLICKS": {
      // Google Ads API calls this "target_spend". Optional cpc_bid_ceiling_micros
      // caps per-click spend when the user wants MAXIMIZE_CLICKS with a ceiling.
      const cap: Record<string, any> = {};
      if (typeof input.target_cpc_cap === "number") {
        cap.cpc_bid_ceiling_micros = Math.round(input.target_cpc_cap * 1_000_000);
      }
      campaign.target_spend = cap;
      break;
    }
  }

  const criteria: Array<Record<string, any>> = [];
  for (const geoId of input.geo_target_ids ?? []) {
    criteria.push({ location: { geo_target_constant: `geoTargetConstants/${geoId}` } });
  }

  // Always add a language criterion when geo targeting or language is being set
  // (default to English "1000"). When neither is provided, leave criteria empty
  // so the back-compat SEARCH case stays a no-op.
  const hasGeo = (input.geo_target_ids?.length ?? 0) > 0;
  if (hasGeo || input.language_id) {
    const langId = input.language_id ?? "1000";
    criteria.push({ language: { language_constant: `languageConstants/${langId}` } });
  }

  return {
    budget,
    campaign,
    criteria,
  };
}
