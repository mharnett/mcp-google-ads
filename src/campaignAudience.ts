// Pure builders for a campaign's (or ad group's) audience mode and for
// campaign-level user-list criteria.
//
// targeting_setting.target_restrictions is a whole list: writing only the
// AUDIENCE entry drops every other dimension's setting. So the mode is changed
// with target_restriction_operations instead. Per targeting_setting.proto (v26),
// "Adding a target restriction with a targeting dimension that already exists
// causes the existing target restriction to be replaced with the new value", so
// one ADD touches AUDIENCE alone, with no read-then-write race.
import { enums } from "google-ads-api";

export type AudienceMode = "OBSERVATION" | "TARGETING";
/** NOT_SET: no AUDIENCE entry. Google treats that as Targeting. */
export type CurrentAudienceMode = AudienceMode | "NOT_SET";

/** TargetRestrictionOperation.Operator.ADD; google-ads-api exports no enum for it. */
const OPERATOR_ADD = 2;

export interface TargetRestriction {
  targeting_dimension?: number | string | null;
  bid_only?: boolean | null;
}

export function buildAudienceModeUpdate(resourceName: string, mode: AudienceMode): Record<string, any> {
  if (mode !== "OBSERVATION" && mode !== "TARGETING") {
    throw new Error(`mode must be OBSERVATION or TARGETING, got ${JSON.stringify(mode)}. Nothing was changed.`);
  }
  return {
    resource_name: resourceName,
    targeting_setting: {
      target_restriction_operations: [
        {
          operator: OPERATOR_ADD,
          value: { targeting_dimension: enums.TargetingDimension.AUDIENCE, bid_only: mode === "OBSERVATION" },
        },
      ],
    },
  };
}

/** Restrictions with the dimension named and a missing bid_only read as false, Google's default. */
export function describeRestrictions(
  restrictions: TargetRestriction[] | null | undefined
): Array<{ targeting_dimension: string; bid_only: boolean }> {
  return (restrictions ?? []).map((r) => ({
    targeting_dimension:
      typeof r.targeting_dimension === "number"
        ? enums.TargetingDimension[r.targeting_dimension] ?? `UNKNOWN(${r.targeting_dimension})`
        : String(r.targeting_dimension ?? "UNSPECIFIED"),
    bid_only: r.bid_only === true,
  }));
}

export function audienceModeOf(restrictions: TargetRestriction[] | null | undefined): CurrentAudienceMode {
  const audience = describeRestrictions(restrictions).find((r) => r.targeting_dimension === "AUDIENCE");
  if (!audience) return "NOT_SET";
  return audience.bid_only ? "OBSERVATION" : "TARGETING";
}

export function buildCampaignUserListCriterion(
  campaignResourceName: string,
  userListResourceName: string,
  negative: boolean
): Record<string, any> {
  return { campaign: campaignResourceName, user_list: { user_list: userListResourceName }, negative };
}

/** ad_group_criterion types that fall under the AUDIENCE targeting dimension. */
export const AUDIENCE_CRITERION_TYPES = [
  "USER_LIST",
  "USER_INTEREST",
  "CUSTOM_AFFINITY",
  "CUSTOM_INTENT",
  "CUSTOM_AUDIENCE",
  "COMBINED_AUDIENCE",
  "LIFE_EVENT",
  "AUDIENCE",
] as const;

export interface AdGroupAudienceState {
  id: string;
  name: string;
  campaign: { id: string; name: string };
  /** The ad group's own AUDIENCE entry. */
  mode: CurrentAudienceMode;
  /** The campaign's. Google does not allow a targeting_setting on both levels. */
  campaign_mode: CurrentAudienceMode;
  others: Array<{ targeting_dimension: string; bid_only: boolean }>;
  /** Positive audience criteria already on the ad group. */
  existing_audiences: number;
}

/** The mode that governs delivery: the ad group's entry, else the campaign's. */
export function effectiveAudienceMode(s: Pick<AdGroupAudienceState, "mode" | "campaign_mode">): CurrentAudienceMode {
  return s.mode === "NOT_SET" ? s.campaign_mode : s.mode;
}

/**
 * Why an Observation attach must not go ahead on this ad group, or null. An
 * ad group on Targeting is never switched on the caller's behalf, and neither
 * is an unset one that already has audiences: those restrict delivery today, so
 * writing bid_only: true would widen it.
 */
export function observationAttachRefusal(s: AdGroupAudienceState): string | null {
  const label = `"${s.name}" (id ${s.id})`;
  if (s.mode === "TARGETING") return `${label} is set to TARGETING`;
  if (s.campaign_mode === "TARGETING") return `${label} is in campaign "${s.campaign.name}" (id ${s.campaign.id}), which is set to TARGETING`;
  if (effectiveAudienceMode(s) === "NOT_SET" && s.existing_audiences > 0) {
    return `${label} has no audience setting, which Google treats as TARGETING, and ${s.existing_audiences} audience(s) already restricting its delivery`;
  }
  return null;
}
