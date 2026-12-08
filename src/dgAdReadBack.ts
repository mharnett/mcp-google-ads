/**
 * Read-back for Demand Gen ad creates: after the mutate, read the created ad
 * with GAQL and fail loudly when any asset the caller asked for is not on the
 * saved ad.
 *
 * Why: the client library encodes each request with the API's proto and drops
 * any key the proto doesn't have. DemandGenMultiAssetAdInfo has no `videos`
 * field, so video_asset_ids sent on a multi-asset ad vanished on the wire and
 * Google created an image-only ad while the tool reported success (20 ads on
 * 2026-08-03). A success response proves the write layer only; this proves the
 * saved ad.
 *
 * A failed or empty read is never taken to mean the assets are fine. The ad
 * already exists (PAUSED) when this runs; it is reported, not removed.
 */

import { escapeGaqlString } from "./gaqlSanitize.js";

/** The ad-info field on `ad` that holds the Demand Gen ad, e.g. demand_gen_multi_asset_ad. */
export type DgAdField = "demand_gen_multi_asset_ad" | "demand_gen_video_responsive_ad";

/** Requested asset ids per asset-list field of the ad info (only non-empty lists are checked). */
export type RequestedAssets = Record<string, string[] | undefined>;

export class DgReadBackError extends Error {
  constructor(
    message: string,
    readonly resource_name: string,
    readonly ad_id: string | undefined
  ) {
    super(message);
    this.name = "DgReadBackError";
  }
}

export function readBackQuery(resourceName: string, adField: DgAdField, fields: string[]): string {
  const select = ["ad_group_ad.resource_name", "ad_group_ad.ad.id", ...fields.map((f) => `ad_group_ad.ad.${adField}.${f}`)];
  return (
    "SELECT " + select.join(", ") + " FROM ad_group_ad WHERE ad_group_ad.resource_name = '" + escapeGaqlString(resourceName) + "'"
  );
}

const assetId = (ref: any): string => String(ref?.asset ?? "").split("/").pop() ?? "";

/**
 * Requested ids not present on the saved ad info, as "field: id, id" strings.
 * Order-insensitive; extra assets on the saved ad are not an error.
 */
export function missingRequestedAssets(requested: RequestedAssets, savedAdInfo: any): string[] {
  const missing: string[] = [];
  for (const [field, ids] of Object.entries(requested)) {
    if (!ids?.length) continue;
    const saved = new Set(((savedAdInfo?.[field] as any[]) ?? []).map(assetId));
    const absent = ids.map(String).filter((id) => !saved.has(id));
    if (absent.length) missing.push(`${field}: ${absent.join(", ")}`);
  }
  return missing;
}

export async function verifyCreatedDgAd(
  query: (gaql: string) => Promise<any[]>,
  resourceName: string,
  adField: DgAdField,
  requested: RequestedAssets
): Promise<{ verified: true; missing: [] }> {
  const adId = resourceName.split("~").pop();
  const fields = Object.keys(requested).filter((f) => requested[f]?.length);
  const kept = `The ad exists (PAUSED) and was not removed: fix it in Google Ads or pause/remove it.`;
  let rows: any[];
  try {
    rows = await query(readBackQuery(resourceName, adField, fields.length ? fields : ["business_name"]));
  } catch (e: any) {
    throw new DgReadBackError(
      `Demand Gen ad ${adId} was created but could not be read back to confirm its assets (${e?.message ?? e}). ${kept}`,
      resourceName,
      adId
    );
  }
  const savedInfo = rows?.[0]?.ad_group_ad?.ad?.[adField];
  if (!rows?.length || !savedInfo) {
    throw new DgReadBackError(
      `Demand Gen ad ${adId} was created but could not be read back to confirm its assets (no row for ${resourceName}). ${kept}`,
      resourceName,
      adId
    );
  }
  const missing = missingRequestedAssets(requested, savedInfo);
  if (missing.length) {
    throw new DgReadBackError(
      `Demand Gen ad ${adId} was created WITHOUT requested assets — ${missing.join("; ")}. Google accepted the create but did not save them. ${kept}`,
      resourceName,
      adId
    );
  }
  return { verified: true, missing: [] };
}

/** Extra fields for a tool's failure JSON when the error is a read-back failure. */
export function readBackErrorDetail(e: unknown): Record<string, unknown> {
  return e instanceof DgReadBackError ? { resource_name: e.resource_name, ad_id: e.ad_id, ad_created: true } : {};
}
