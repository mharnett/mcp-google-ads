// Pure helpers for sitelink / asset management tools.
// Extracted so input validation and resource-name parsing are testable
// without hitting the Google Ads API.

import { ENABLE_PATH } from "./assetLinkEnable.js";

export interface AssetUrlUpdate {
  /** Current final URLs of the asset; the update is refused if they differ. */
  expected_old?: string[];
  asset_id: string;
  final_urls: string[];
}

export interface UpdateAssetUrlsArgs {
  customer_id?: string;
  updates: AssetUrlUpdate[];
  confirm?: boolean;
}

export interface PauseAssetLinksArgs {
  customer_id?: string;
  resource_names: string[];
  confirm?: boolean;
}

export type AssetLinkLevel = "customer_asset" | "campaign_asset" | "ad_group_asset";

export interface ParsedAssetLink {
  level: AssetLinkLevel;
  customer_id: string;
  resource_name: string;
}

// Resource name forms:
//   customers/{cid}/customerAssets/{assetId}~{FIELD_TYPE}
//   customers/{cid}/campaignAssets/{campaignId}~{assetId}~{FIELD_TYPE}
//   customers/{cid}/adGroupAssets/{adGroupId}~{assetId}~{FIELD_TYPE}
const RE_CUSTOMER_ASSET = /^customers\/(\d+)\/customerAssets\/[^/]+$/;
const RE_CAMPAIGN_ASSET = /^customers\/(\d+)\/campaignAssets\/[^/]+$/;
const RE_AD_GROUP_ASSET = /^customers\/(\d+)\/adGroupAssets\/[^/]+$/;

export function parseAssetLinkResourceName(rn: string): ParsedAssetLink | { error: string } {
  const trimmed = rn.trim();
  let m = trimmed.match(RE_CUSTOMER_ASSET);
  if (m) return { level: "customer_asset", customer_id: m[1], resource_name: trimmed };
  m = trimmed.match(RE_CAMPAIGN_ASSET);
  if (m) return { level: "campaign_asset", customer_id: m[1], resource_name: trimmed };
  m = trimmed.match(RE_AD_GROUP_ASSET);
  if (m) return { level: "ad_group_asset", customer_id: m[1], resource_name: trimmed };
  return {
    error: `Unrecognized asset-link resource name: "${rn}". Expected customers/{cid}/customerAssets/..., customers/{cid}/campaignAssets/..., or customers/{cid}/adGroupAssets/...`,
  };
}

export function validateFinalUrls(urls: unknown): { ok: true; urls: string[] } | { ok: false; error: string } {
  if (!Array.isArray(urls) || urls.length === 0) {
    return { ok: false, error: "final_urls must be a non-empty array" };
  }
  const cleaned: string[] = [];
  for (const u of urls) {
    if (typeof u !== "string") return { ok: false, error: `final_urls entries must be strings, got ${typeof u}` };
    const t = u.trim();
    if (!t) return { ok: false, error: "final_urls entries must be non-empty" };
    if (!/^https?:\/\//i.test(t)) {
      return { ok: false, error: `final_urls entry "${t}" must start with http:// or https://` };
    }
    cleaned.push(t);
  }
  return { ok: true, urls: cleaned };
}

function coerceArray(v: unknown): unknown[] | undefined {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    const t = v.trim();
    if (t.startsWith("[")) {
      try {
        const p = JSON.parse(t);
        if (Array.isArray(p)) return p;
      } catch { /* fall through */ }
    }
  }
  return undefined;
}

/** expected_old URL list: an array of strings (a JSON-encoded array string is accepted, like other array args). */
function coerceExpectedOldUrls(v: unknown): string[] | null {
  const arr = coerceArray(v);
  if (!arr || !arr.every((x) => typeof x === "string")) return null;
  return arr as string[];
}

export function normalizeUpdateAssetUrlsArgs(raw: Record<string, unknown> | undefined): UpdateAssetUrlsArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;
  const rawUpdates = coerceArray(r.updates);
  if (!rawUpdates || rawUpdates.length === 0) {
    return { error: "updates must be a non-empty array" };
  }
  const updates: AssetUrlUpdate[] = [];
  for (const u of rawUpdates) {
    if (!u || typeof u !== "object") return { error: "each updates entry must be an object" };
    const obj = u as Record<string, unknown>;
    const asset_id = typeof obj.asset_id === "string" ? obj.asset_id.trim()
      : typeof obj.asset_id === "number" ? String(obj.asset_id)
      : "";
    if (!asset_id || !/^\d+$/.test(asset_id)) {
      return { error: `invalid asset_id: ${JSON.stringify(obj.asset_id)}. Expected numeric asset ID.` };
    }
    const v = validateFinalUrls(obj.final_urls);
    if (!v.ok) return { error: `asset_id ${asset_id}: ${v.error}` };
    const update: AssetUrlUpdate = { asset_id, final_urls: v.urls };
    if (obj.expected_old !== undefined) {
      const eo = coerceExpectedOldUrls(obj.expected_old);
      if (!eo) return { error: `asset_id ${asset_id}: expected_old must be an array of strings` };
      update.expected_old = eo;
    }
    updates.push(update);
  }
  return {
    customer_id,
    updates,
    confirm: r.confirm === true || r.confirm === "true",
  };
}

export function normalizePauseAssetLinksArgs(raw: Record<string, unknown> | undefined): PauseAssetLinksArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;
  const rawRns = coerceArray(r.resource_names);
  if (!rawRns || rawRns.length === 0) {
    return { error: "resource_names must be a non-empty array" };
  }
  const resource_names: string[] = [];
  for (const rn of rawRns) {
    if (typeof rn !== "string" || !rn.trim()) {
      return { error: "each resource_names entry must be a non-empty string" };
    }
    const parsed = parseAssetLinkResourceName(rn);
    if ("error" in parsed) return { error: parsed.error };
    resource_names.push(parsed.resource_name);
  }
  return {
    customer_id,
    resource_names,
    confirm: r.confirm === true || r.confirm === "true",
  };
}

export interface UpdateUrlsDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  updates: AssetUrlUpdate[];
  warning: string;
}

export function buildUpdateUrlsDryRun(args: UpdateAssetUrlsArgs): UpdateUrlsDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing changed. Pass confirm: true to actually update.",
    customer_id: args.customer_id ?? "",
    updates: args.updates,
    warning: "Updating an asset's final_urls affects EVERY campaign/ad group/customer link that uses this asset ID. Verify attachments before confirming.",
  };
}

export interface PauseLinksDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  would_pause: {
    customer_asset: string[];
    campaign_asset: string[];
    ad_group_asset: string[];
  };
}

// ============================================
// CREATE SITELINK
// ============================================

export interface CreateSitelinkArgs {
  customer_id?: string;
  link_text: string;
  final_urls: string[];
  description1?: string;
  description2?: string;
  confirm?: boolean;
}

export interface CreateSitelinkDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  link_text: string;
  final_urls: string[];
  description1?: string;
  description2?: string;
}

function validateSitelinkText(value: unknown, field: string, max: number): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: false, error: `${field} must be a string` };
  const t = value.trim();
  if (!t) return { ok: false, error: `${field} must be non-empty` };
  if (t.length > max) return { ok: false, error: `${field} exceeds ${max} chars (got ${t.length})` };
  return { ok: true, value: t };
}

export function normalizeCreateSitelinkArgs(raw: Record<string, unknown> | undefined): CreateSitelinkArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;

  const linkText = validateSitelinkText(r.link_text, "link_text", 25);
  if (!linkText.ok) return { error: linkText.error };

  const urls = validateFinalUrls(r.final_urls);
  if (!urls.ok) return { error: urls.error };

  const out: CreateSitelinkArgs = {
    customer_id,
    link_text: linkText.value,
    final_urls: urls.urls,
    confirm: r.confirm === true || r.confirm === "true",
  };

  if (r.description1 !== undefined && r.description1 !== null && r.description1 !== "") {
    const d = validateSitelinkText(r.description1, "description1", 35);
    if (!d.ok) return { error: d.error };
    out.description1 = d.value;
  }
  if (r.description2 !== undefined && r.description2 !== null && r.description2 !== "") {
    const d = validateSitelinkText(r.description2, "description2", 35);
    if (!d.ok) return { error: d.error };
    out.description2 = d.value;
  }
  if ((out.description1 && !out.description2) || (!out.description1 && out.description2)) {
    return { error: "description1 and description2 must both be set or both omitted" };
  }
  return out;
}

export function buildCreateSitelinkDryRun(args: CreateSitelinkArgs): CreateSitelinkDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing created. Pass confirm: true to actually create the sitelink asset.",
    customer_id: args.customer_id ?? "",
    link_text: args.link_text,
    final_urls: args.final_urls,
    description1: args.description1,
    description2: args.description2,
  };
}

// ============================================
// REPLACE SITELINK URL
// ============================================

export interface ReplaceSitelinkArgs {
  customer_id?: string;
  old_asset_id: string;
  new_final_urls: string[];
  /** Current final URLs of the old asset; the replace is refused if they differ. */
  expected_old?: string[];
  new_link_text?: string;
  new_description1?: string;
  new_description2?: string;
  confirm?: boolean;
}

export interface ReplaceSitelinkDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  old_asset_id: string;
  new_final_urls: string[];
  new_link_text_override?: string;
  warning: string;
}

export function normalizeReplaceSitelinkArgs(raw: Record<string, unknown> | undefined): ReplaceSitelinkArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;

  const assetIdRaw = typeof r.old_asset_id === "string" ? r.old_asset_id.trim()
    : typeof r.old_asset_id === "number" ? String(r.old_asset_id)
    : "";
  if (!assetIdRaw || !/^\d+$/.test(assetIdRaw)) {
    return { error: `invalid old_asset_id: ${JSON.stringify(r.old_asset_id)}. Expected numeric asset ID.` };
  }

  const urls = validateFinalUrls(r.new_final_urls);
  if (!urls.ok) return { error: urls.error };

  const out: ReplaceSitelinkArgs = {
    customer_id,
    old_asset_id: assetIdRaw,
    new_final_urls: urls.urls,
    confirm: r.confirm === true || r.confirm === "true",
  };
  if (r.expected_old !== undefined) {
    const eo = coerceExpectedOldUrls(r.expected_old);
    if (!eo) return { error: "expected_old must be an array of strings" };
    out.expected_old = eo;
  }

  if (r.new_link_text !== undefined && r.new_link_text !== null && r.new_link_text !== "") {
    const d = validateSitelinkText(r.new_link_text, "new_link_text", 25);
    if (!d.ok) return { error: d.error };
    out.new_link_text = d.value;
  }
  if (r.new_description1 !== undefined && r.new_description1 !== null && r.new_description1 !== "") {
    const d = validateSitelinkText(r.new_description1, "new_description1", 35);
    if (!d.ok) return { error: d.error };
    out.new_description1 = d.value;
  }
  if (r.new_description2 !== undefined && r.new_description2 !== null && r.new_description2 !== "") {
    const d = validateSitelinkText(r.new_description2, "new_description2", 35);
    if (!d.ok) return { error: d.error };
    out.new_description2 = d.value;
  }
  return out;
}

export function buildReplaceSitelinkDryRun(args: ReplaceSitelinkArgs): ReplaceSitelinkDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing changed. Pass confirm: true to replace the sitelink.",
    customer_id: args.customer_id ?? "",
    old_asset_id: args.old_asset_id,
    new_final_urls: args.new_final_urls,
    new_link_text_override: args.new_link_text,
    warning: "Will create a NEW sitelink asset, re-link every campaign/ad-group/customer link currently pointing at old_asset_id, then remove the old links. The old Asset itself is NOT deleted and can still be re-used manually.",
  };
}

export interface AssetLinkCandidate {
  resource_name: string;
  attach_to: string;
  parent_status: string;
}

export interface PartitionedAssetLinks<T extends AssetLinkCandidate = AssetLinkCandidate> {
  active: T[];
  skippedRemoved: T[];
}

// Google Ads rejects campaign_asset/ad_group_asset mutate operations (both
// create and remove) whose parent campaign/ad group is REMOVED --
// OPERATION_NOT_PERMITTED_FOR_REMOVED_RESOURCE -- even when the link's own
// status is still ENABLED (a real, observed state: a campaign can be removed
// while old ENABLED links to it are left behind, permanently frozen). A batch
// mutate containing even one such link fails the WHOLE call, not just that
// link. replaceSitelinkUrl must filter these out before building its migrate
// batch; the caller decides what to do with skippedRemoved (report + leave
// alone -- they're already 100% inert, can't serve, and can't be touched).
export function partitionAssetLinksByParentStatus<T extends AssetLinkCandidate>(
  rows: T[]
): PartitionedAssetLinks<T> {
  const active: T[] = [];
  const skippedRemoved: T[] = [];
  for (const r of rows) {
    (r.parent_status === "REMOVED" ? skippedRemoved : active).push(r);
  }
  return { active, skippedRemoved };
}

// ============================================
// CREATE CALLOUT
// ============================================

export interface CreateCalloutArgs {
  customer_id?: string;
  callout_text: string;
  confirm?: boolean;
}

export interface CreateCalloutDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  callout_text: string;
}

export function normalizeCreateCalloutArgs(raw: Record<string, unknown> | undefined): CreateCalloutArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;

  const calloutText = validateSitelinkText(r.callout_text, "callout_text", 25);
  if (!calloutText.ok) return { error: calloutText.error };

  return {
    customer_id,
    callout_text: calloutText.value,
    confirm: r.confirm === true || r.confirm === "true",
  };
}

export function buildCreateCalloutDryRun(args: CreateCalloutArgs): CreateCalloutDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing created. Pass confirm: true to actually create the callout asset.",
    customer_id: args.customer_id ?? "",
    callout_text: args.callout_text,
  };
}

// ============================================
// CREATE STRUCTURED SNIPPET
// ============================================

// Google Ads structured-snippet headers are drawn from a fixed, Google-defined
// list (STRUCTURED_SNIPPET_HEADER_INVALID otherwise) -- not a free-text field.
// https://support.google.com/google-ads/answer/7332837
export const STRUCTURED_SNIPPET_HEADERS = [
  "Amenities",
  "Brands",
  "Courses",
  "Degree programs",
  "Destinations",
  "Featured hotels",
  "Insurance coverage",
  "Models",
  "Neighborhoods",
  "Service catalog",
  "Shows",
  "Styles",
  "Types",
] as const;

const STRUCTURED_SNIPPET_HEADERS_BY_LOWER = new Map(
  STRUCTURED_SNIPPET_HEADERS.map(h => [h.toLowerCase(), h])
);

export interface CreateStructuredSnippetArgs {
  customer_id?: string;
  header: string;
  values: string[];
  confirm?: boolean;
}

export interface CreateStructuredSnippetDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  header: string;
  values: string[];
}

export function normalizeCreateStructuredSnippetArgs(raw: Record<string, unknown> | undefined): CreateStructuredSnippetArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;

  if (typeof r.header !== "string" || !r.header.trim()) {
    return { error: "header must be a non-empty string" };
  }
  const canonicalHeader = STRUCTURED_SNIPPET_HEADERS_BY_LOWER.get(r.header.trim().toLowerCase());
  if (!canonicalHeader) {
    return {
      error: `Unrecognized structured-snippet header "${r.header}". Must be one of: ${STRUCTURED_SNIPPET_HEADERS.join(", ")}.`,
    };
  }

  const rawValues = coerceArray(r.values);
  if (!rawValues || rawValues.length < 3 || rawValues.length > 10) {
    return { error: `values must be an array of 3-10 strings (got ${rawValues?.length ?? 0})` };
  }
  const values: string[] = [];
  for (const v of rawValues) {
    const validated = validateSitelinkText(v, "values entry", 25);
    if (!validated.ok) return { error: validated.error };
    values.push(validated.value);
  }

  return {
    customer_id,
    header: canonicalHeader,
    values,
    confirm: r.confirm === true || r.confirm === "true",
  };
}

export function buildCreateStructuredSnippetDryRun(args: CreateStructuredSnippetArgs): CreateStructuredSnippetDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing created. Pass confirm: true to actually create the structured snippet asset.",
    customer_id: args.customer_id ?? "",
    header: args.header,
    values: args.values,
  };
}

// ============================================
// LINK ASSET TO CUSTOMER (account-level link)
// ============================================

export const CUSTOMER_ASSET_FIELD_TYPES = ["SITELINK", "CALLOUT", "STRUCTURED_SNIPPET"] as const;
export type CustomerAssetFieldType = (typeof CUSTOMER_ASSET_FIELD_TYPES)[number];

export interface LinkAssetToCustomerArgs {
  customer_id?: string;
  asset_id: string;
  field_type: CustomerAssetFieldType;
  confirm?: boolean;
}

export interface LinkAssetToCustomerDryRun {
  dry_run: true;
  message: string;
  customer_id: string;
  asset_id: string;
  field_type: CustomerAssetFieldType;
  status: "PAUSED";
  enable_path: string;
}

export function normalizeLinkAssetToCustomerArgs(raw: Record<string, unknown> | undefined): LinkAssetToCustomerArgs | { error: string } {
  const r = raw ?? {};
  const customer_id = typeof r.customer_id === "string" ? r.customer_id : undefined;

  const assetIdRaw = typeof r.asset_id === "string" ? r.asset_id.trim()
    : typeof r.asset_id === "number" ? String(r.asset_id)
    : "";
  if (!assetIdRaw || !/^\d+$/.test(assetIdRaw)) {
    return { error: `invalid asset_id: ${JSON.stringify(r.asset_id)}. Expected numeric asset ID.` };
  }

  if (typeof r.field_type !== "string" || !r.field_type.trim()) {
    return { error: "field_type must be a non-empty string" };
  }
  const fieldType = r.field_type.trim().toUpperCase();
  if (!(CUSTOMER_ASSET_FIELD_TYPES as readonly string[]).includes(fieldType)) {
    return { error: `Unsupported field_type: "${r.field_type}". Supported values: ${CUSTOMER_ASSET_FIELD_TYPES.join(", ")}` };
  }

  return {
    customer_id,
    asset_id: assetIdRaw,
    field_type: fieldType as CustomerAssetFieldType,
    confirm: r.confirm === true || r.confirm === "true",
  };
}

export function buildLinkAssetToCustomerDryRun(args: LinkAssetToCustomerArgs): LinkAssetToCustomerDryRun {
  return {
    dry_run: true,
    message: "DRY RUN. Nothing linked. Pass confirm: true to link the asset at the customer (account) level, PAUSED.",
    customer_id: args.customer_id ?? "",
    asset_id: args.asset_id,
    field_type: args.field_type,
    status: "PAUSED",
    enable_path: ENABLE_PATH,
  };
}

export function buildPauseLinksDryRun(args: PauseAssetLinksArgs): PauseLinksDryRun {
  const would: PauseLinksDryRun["would_pause"] = {
    customer_asset: [],
    campaign_asset: [],
    ad_group_asset: [],
  };
  for (const rn of args.resource_names) {
    const parsed = parseAssetLinkResourceName(rn);
    if (!("error" in parsed)) {
      would[parsed.level].push(parsed.resource_name);
    }
  }
  return {
    dry_run: true,
    message: "DRY RUN. Nothing paused. Pass confirm: true to actually pause.",
    customer_id: args.customer_id ?? "",
    would_pause: would,
  };
}

// ---------------------------------------------------------------------------
// google_ads_update_demand_gen_multi_asset_ad: MCP args -> manager input, kept
// out of the index.ts switch so the passthrough (validate_only, expected_old)
// is unit-testable.
// ---------------------------------------------------------------------------

export interface UpdateDemandGenMultiAssetAdInput {
  ad_resource_name: string;
  headlines?: Array<string | { text: string; pinned_position?: number }>;
  /** Not an API field on multi-asset ads; passed through only so the manager can refuse it loudly. */
  long_headlines?: string[];
  descriptions?: string[];
  /** Image assets to APPEND (numeric id or customers/X/assets/Y); live images are kept. */
  add_marketing_image_asset_ids?: string[];
  add_square_marketing_image_asset_ids?: string[];
  add_portrait_marketing_image_asset_ids?: string[];
  add_logo_image_asset_ids?: string[];
  labels?: string[];
  expected_old?: { headlines?: string[]; descriptions?: string[] };
  validate_only?: boolean;
}

export function normalizeUpdateDemandGenMultiAssetAdArgs(args: Record<string, unknown> | undefined): {
  customerId: string;
  input: UpdateDemandGenMultiAssetAdInput;
} {
  return {
    customerId: (args?.customer_id as string) || "",
    input: {
      ad_resource_name: args?.ad_resource_name as string,
      headlines: args?.headlines as UpdateDemandGenMultiAssetAdInput["headlines"],
      long_headlines: args?.long_headlines as string[] | undefined,
      descriptions: args?.descriptions as string[] | undefined,
      add_marketing_image_asset_ids: args?.add_marketing_image_asset_ids as string[] | undefined,
      add_square_marketing_image_asset_ids: args?.add_square_marketing_image_asset_ids as string[] | undefined,
      add_portrait_marketing_image_asset_ids: args?.add_portrait_marketing_image_asset_ids as string[] | undefined,
      add_logo_image_asset_ids: args?.add_logo_image_asset_ids as string[] | undefined,
      labels: args?.labels as string[] | undefined,
      expected_old: args?.expected_old as UpdateDemandGenMultiAssetAdInput["expected_old"],
      validate_only: args?.validate_only === true,
    },
  };
}
