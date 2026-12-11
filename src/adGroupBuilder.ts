import { enums } from "google-ads-api";

/**
 * Pure builder for ad-group creation payloads. Separate from the manager so
 * it can be unit-tested without stubbing the live API.
 *
 * DEMAND_GEN_MULTI_ASSET_AD_GROUP uses the string enum name rather than the
 * integer 21. The v23 library's local enum map does not include 21, so integer
 * 21 gets JSON-serialized as "UNKNOWN_ENUM_VALUE_AdGroupType_21" which the API
 * rejects. Passing the string name directly bypasses the local enum lookup.
 * DG creation still flows through customer.mutateResources to avoid the typed
 * AdGroup.create path which only accepts known client-side enum values.
 */

export type AdGroupTypeName = "SEARCH_STANDARD" | "DEMAND_GEN_MULTI_ASSET_AD_GROUP";

/**
 * Demand Gen channel names accepted by google_ads_create_ad_group, mapped to
 * the fields of demand_gen_ad_group_settings.channel_controls.selected_channels.
 */
export const DEMAND_GEN_CHANNELS = {
  DISCOVER: "discover",
  GMAIL: "gmail",
  DISPLAY: "display",
  YOUTUBE_IN_FEED: "youtube_in_feed",
  YOUTUBE_IN_STREAM: "youtube_in_stream",
  YOUTUBE_SHORTS: "youtube_shorts",
} as const;
export type DemandGenChannelName = keyof typeof DEMAND_GEN_CHANNELS;
type SelectedChannels = Record<(typeof DEMAND_GEN_CHANNELS)[DemandGenChannelName], boolean>;

export interface AdGroupCreateInput {
  customer_id_clean: string; // without dashes
  name: string;
  campaign_id: string;
  cpc_bid_micros?: number;
  type?: AdGroupTypeName;
  /** Required for Demand Gen; refused for Search. */
  demand_gen_channels?: string[];
}

export interface AdGroupCreatePayload {
  name: string;
  campaign: string;
  status: number;
  cpc_bid_micros: number;
  type: number | string;
  optimized_targeting_enabled?: boolean;
  demand_gen_ad_group_settings?: {
    channel_controls: { selected_channels: SelectedChannels };
  };
}

/**
 * Explicit channel selection for a Demand Gen ad group. With no selection
 * Google applies its default (all Google-owned channels: YouTube in-feed,
 * in-stream and Shorts, Discover, Gmail). Origin 2026-12-11: an ad group built
 * here without channels served mostly on YouTube while its Discover-only
 * siblings did not. So every channel is written, on or off, and an empty
 * selection is refused rather than left to the default.
 */
export function buildDemandGenChannelControls(channels: string[] | undefined) {
  if (!channels || channels.length === 0) {
    throw new Error(
      "demand_gen_channels is required for a Demand Gen ad group: name the channels it " +
        `serves on (${Object.keys(DEMAND_GEN_CHANNELS).join(", ")}). Without it Google ` +
        "applies its default of every Google-owned channel, YouTube included.",
    );
  }
  const unknown = channels.filter((c) => !(c in DEMAND_GEN_CHANNELS));
  if (unknown.length) {
    throw new Error(
      `demand_gen_channels: unknown channel(s) ${unknown.join(", ")}; expected ` +
        Object.keys(DEMAND_GEN_CHANNELS).join(", "),
    );
  }
  const selected = Object.fromEntries(
    Object.values(DEMAND_GEN_CHANNELS).map((field) => [field, false]),
  ) as SelectedChannels;
  for (const c of channels) selected[DEMAND_GEN_CHANNELS[c as DemandGenChannelName]] = true;
  return { channel_controls: { selected_channels: selected } };
}

export function buildAdGroupCreatePayload(input: AdGroupCreateInput): AdGroupCreatePayload {
  const isDemandGen = input.type === "DEMAND_GEN_MULTI_ASSET_AD_GROUP";
  if (!isDemandGen && input.demand_gen_channels !== undefined) {
    throw new Error("demand_gen_channels applies only to Demand Gen ad groups (type DEMAND_GEN_MULTI_ASSET_AD_GROUP).");
  }
  const typeEnum: number | string = isDemandGen
    ? "DEMAND_GEN_MULTI_ASSET_AD_GROUP"  // string name avoids the unknown-enum serialization
    : enums.AdGroupType.SEARCH_STANDARD;

  const payload: AdGroupCreatePayload = {
    name: input.name,
    campaign: `customers/${input.customer_id_clean}/campaigns/${input.campaign_id}`,
    status: enums.AdGroupStatus.PAUSED,
    cpc_bid_micros: input.cpc_bid_micros ?? 1_000_000,
    type: typeEnum,
  };

  // DG safety gate: Optimized Targeting OFF on every DG ad group at creation.
  // Google's default is ON and routinely expands beyond the audiences we attach.
  // Mirrors the same rule in a client's script-side DG builder.
  if (isDemandGen) {
    payload.optimized_targeting_enabled = false;
    payload.demand_gen_ad_group_settings = buildDemandGenChannelControls(input.demand_gen_channels);
  }

  return payload;
}
