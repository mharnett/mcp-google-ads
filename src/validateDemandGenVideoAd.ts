/**
 * Pure validation and payload building for Demand Gen video responsive ads
 * (ad.demand_gen_video_responsive_ad, DemandGenVideoResponsiveAdInfo): the
 * Demand Gen ad type that carries YouTube videos. Multi-asset ads have no
 * video field (validateDemandGenAd.ts).
 *
 * Rules enforced here are only the ones the API reference states for v24:
 *   - videos:            Required (AdVideoAsset refs)
 *   - logo_images:       Required (AdImageAsset refs, 1:1, ≥128x128)
 *   - business_name:     Required (an AdTextAsset, not a plain string)
 *   - companion_banners: "only a single value ... is supported"
 *   - call_to_actions:   refs to CallToActionAsset assets (not a CTA enum)
 * plus final_urls ≥ 1, as on every Demand Gen ad. The reference states no
 * counts or character limits for headlines, long headlines, descriptions or
 * breadcrumbs, so those are left to Google: run with validate_only first.
 */

export interface DemandGenVideoAdInput {
  final_urls: string[];
  business_name: string;
  /** Optional internal ad name (not user-facing), set at creation. */
  name?: string;
  video_asset_ids: string[];
  logo_image_asset_ids: string[];
  companion_banner_asset_ids?: string[];
  call_to_action_asset_ids?: string[];
  headlines?: string[];
  long_headlines?: string[];
  descriptions?: string[];
  breadcrumb1?: string;
  breadcrumb2?: string;
}

export interface DemandGenVideoAdPayload {
  ad_group: string;
  status: number;
  ad: {
    name?: string;
    final_urls: string[];
    demand_gen_video_responsive_ad: Record<string, any>;
  };
}

const ASSET_LISTS = [
  "video_asset_ids",
  "logo_image_asset_ids",
  "companion_banner_asset_ids",
  "call_to_action_asset_ids",
] as const;

export function validateDemandGenVideoAd(ad: DemandGenVideoAdInput): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!ad.final_urls?.length) errors.push("At least one final URL is required");
  if (!ad.business_name || !ad.business_name.trim()) errors.push("business_name is required");
  if (!ad.video_asset_ids?.length) {
    errors.push("video_asset_ids: at least one YouTube video asset id is required");
  }
  if (!ad.logo_image_asset_ids?.length) {
    errors.push("logo_image_asset_ids: at least one 1:1 logo image asset id is required");
  }
  if ((ad.companion_banner_asset_ids?.length ?? 0) > 1) {
    errors.push("companion_banner_asset_ids: the API supports only one companion banner");
  }
  for (const field of ASSET_LISTS) {
    const bad = (ad[field] ?? []).filter((id) => !/^\d{1,20}$/.test(String(id).trim()));
    if (bad.length) errors.push(`${field}: asset ids must be numeric (got ${bad.join(", ")})`);
  }
  return { valid: errors.length === 0, errors };
}

export function buildDemandGenVideoAdPayload(args: {
  customer_id_clean: string;
  ad_group_id: string;
  input: DemandGenVideoAdInput;
}): DemandGenVideoAdPayload {
  const { customer_id_clean, ad_group_id, input } = args;
  const refs = (ids?: string[]) =>
    (ids ?? []).map((id) => ({ asset: `customers/${customer_id_clean}/assets/${String(id).trim()}` }));
  const texts = (list?: string[]) => (list ?? []).map((text) => ({ text }));

  const info: Record<string, any> = {
    videos: refs(input.video_asset_ids),
    logo_images: refs(input.logo_image_asset_ids),
    business_name: { text: input.business_name },
  };
  if (input.companion_banner_asset_ids?.length) info.companion_banners = refs(input.companion_banner_asset_ids);
  if (input.call_to_action_asset_ids?.length) info.call_to_actions = refs(input.call_to_action_asset_ids);
  if (input.headlines?.length) info.headlines = texts(input.headlines);
  if (input.long_headlines?.length) info.long_headlines = texts(input.long_headlines);
  if (input.descriptions?.length) info.descriptions = texts(input.descriptions);
  if (input.breadcrumb1) info.breadcrumb1 = input.breadcrumb1;
  if (input.breadcrumb2) info.breadcrumb2 = input.breadcrumb2;

  const ad: DemandGenVideoAdPayload["ad"] = { final_urls: input.final_urls, demand_gen_video_responsive_ad: info };
  if (input.name) ad.name = input.name;
  // PAUSED (AdGroupAdStatus 3): Claude creates, a human reviews and enables.
  return { ad_group: `customers/${customer_id_clean}/adGroups/${ad_group_id}`, status: 3, ad };
}
