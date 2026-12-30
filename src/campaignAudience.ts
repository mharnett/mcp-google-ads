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
