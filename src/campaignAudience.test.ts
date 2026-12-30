import { describe, expect, it } from "vitest";
import { enums } from "google-ads-api";

import { audienceModeOf, buildAudienceModeUpdate, buildCampaignUserListCriterion, describeRestrictions } from "./campaignAudience.js";

const RN = "customers/1234567890/campaigns/31";

describe("buildAudienceModeUpdate", () => {
  it("OBSERVATION sends one ADD operation for AUDIENCE with bid_only true, and no target_restrictions list", () => {
    expect(buildAudienceModeUpdate(RN, "OBSERVATION")).toEqual({
      resource_name: RN,
      targeting_setting: {
        target_restriction_operations: [
          { operator: 2, value: { targeting_dimension: enums.TargetingDimension.AUDIENCE, bid_only: true } },
        ],
      },
    });
  });

  it("TARGETING sends bid_only false explicitly", () => {
    const u: any = buildAudienceModeUpdate(RN, "TARGETING");
    expect(u.targeting_setting.target_restriction_operations[0].value).toEqual({ targeting_dimension: 3, bid_only: false });
  });

  it("refuses any other mode", () => {
    expect(() => buildAudienceModeUpdate(RN, "observation" as any)).toThrow(/OBSERVATION or TARGETING/);
  });
});

describe("audienceModeOf", () => {
  it.each([
    [[{ targeting_dimension: 3, bid_only: true }], "OBSERVATION"],
    [[{ targeting_dimension: "AUDIENCE", bid_only: true }], "OBSERVATION"],
    [[{ targeting_dimension: 3, bid_only: false }], "TARGETING"],
    // proto3 can drop a false; Google documents a missing bid_only as false.
    [[{ targeting_dimension: 3 }], "TARGETING"],
    [[{ targeting_dimension: 7, bid_only: true }], "NOT_SET"],
    [[], "NOT_SET"],
    [undefined, "NOT_SET"],
  ])("%j -> %s", (restrictions, mode) => {
    expect(audienceModeOf(restrictions as any)).toBe(mode);
  });
});

it("describeRestrictions names each dimension", () => {
  expect(describeRestrictions([{ targeting_dimension: 7, bid_only: true }, { targeting_dimension: "AUDIENCE" }])).toEqual([
    { targeting_dimension: "PLACEMENT", bid_only: true },
    { targeting_dimension: "AUDIENCE", bid_only: false },
  ]);
});

describe("buildCampaignUserListCriterion", () => {
  const LIST = "customers/1234567890/userLists/81";
  it("always states negative, true or false", () => {
    expect(buildCampaignUserListCriterion(RN, LIST, true)).toEqual({ campaign: RN, user_list: { user_list: LIST }, negative: true });
    expect(buildCampaignUserListCriterion(RN, LIST, false)).toEqual({ campaign: RN, user_list: { user_list: LIST }, negative: false });
  });
});
