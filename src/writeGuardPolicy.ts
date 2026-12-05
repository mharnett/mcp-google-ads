// Write-guard policy, read from the client's own policy file at
// <client folder>/google_ads/config/write_guards.json, next to the
// platform_policy.yaml that assetAutomationPolicy.ts reads.
//
//   * No client folder, or no file: default-off. No URL lint and no name
//     checks run, and the tool reports `write_guards.source: "default-off"`.
//     This is the behaviour before write guards existed, so an install with no
//     policy file sees no change.
//   * A file that exists but is malformed, has an unknown key or a wrong type:
//     PolicyError, which refuses the write. A typo must never silently turn a
//     check off.
//
// JSON, not YAML: the MCP has no YAML dependency and these rules carry lists
// and maps the hand-rolled YAML reader in assetAutomationPolicy.ts does not
// parse. The url_lint keys match the client's Python UTM rules file, so the
// same values can be copied across.

import { existsSync, readFileSync } from "fs";
import { join } from "path";

import { PolicyError } from "./assetAutomationPolicy.js";
import type { UrlLintRules } from "./urlLint.js";

export const GUARD_POLICY_RELATIVE_PATH = join("google_ads", "config", "write_guards.json");

export interface NameTokenRules {
  /** Timeframe token vs the real flight end (create, rename, end-date change). */
  timeframe?: boolean;
  /** RTG token vs a site-visitor audience (audience attach). */
  rtg?: boolean;
  /** Campaign-name length cap (create, rename). */
  max_name_length?: number;
}

export interface ResolvedGuardPolicy {
  source: "policy-file" | "default-off";
  path: string | null;
  url_lint: UrlLintRules | null;
  name_tokens: NameTokenRules | null;
}

const TOP_KEYS = new Set(["url_lint", "name_tokens", "_comment"]);
const URL_KEYS = new Set([
  "required_params",
  "optional_params",
  "sources",
  "mediums",
  "source_medium_pairs",
  "content_format",
  "sf_src_cmpid",
  "campaign_name_linter",
  "url_rules",
  "value_rules",
  "utm_campaign_max_length",
  "extra_macros",
  "_comment",
]);
const NAME_KEYS = new Set(["timeframe", "rtg", "max_name_length", "_comment"]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkKeys(obj: Record<string, unknown>, allowed: Set<string>, where: string, prefix: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.has(k)).sort();
  if (unknown.length) {
    throw new PolicyError(`${where}: unknown key(s): ${unknown.map((k) => prefix + k).join(", ")}`);
  }
}

function strList(v: unknown, field: string, where: string): string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
    throw new PolicyError(`${where}: ${field} must be a list of strings`);
  }
  return v as string[];
}

function bool(v: unknown, field: string, where: string): boolean {
  if (typeof v !== "boolean") throw new PolicyError(`${where}: ${field} must be true or false`);
  return v;
}

function posInt(v: unknown, field: string, where: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
    throw new PolicyError(`${where}: ${field} must be a positive integer`);
  }
  return v;
}

/** Validate and normalize url_lint rules (sources lowercased unless case-sensitive). */
export function normalizeUrlLintRules(raw: unknown, where = "write guard policy"): UrlLintRules {
  if (!isObj(raw)) throw new PolicyError(`${where}: url_lint must be an object`);
  checkKeys(raw, URL_KEYS, where, "url_lint.");
  const r: UrlLintRules = {};
  if (raw.required_params !== undefined) r.required_params = strList(raw.required_params, "url_lint.required_params", where);
  if (raw.mediums !== undefined) r.mediums = strList(raw.mediums, "url_lint.mediums", where);
  if (raw.extra_macros !== undefined) r.extra_macros = strList(raw.extra_macros, "url_lint.extra_macros", where);
  if (raw.utm_campaign_max_length !== undefined) {
    r.utm_campaign_max_length = posInt(raw.utm_campaign_max_length, "url_lint.utm_campaign_max_length", where);
  }
  if (raw.value_rules !== undefined) {
    if (!isObj(raw.value_rules)) throw new PolicyError(`${where}: url_lint.value_rules must be an object`);
    const vr: NonNullable<UrlLintRules["value_rules"]> = {};
    for (const [k, v] of Object.entries(raw.value_rules)) {
      if (!["no_spaces", "case_sensitive_source", "case_sensitive_medium"].includes(k)) {
        throw new PolicyError(`${where}: unknown key(s): url_lint.value_rules.${k}`);
      }
      (vr as any)[k] = bool(v, `url_lint.value_rules.${k}`, where);
    }
    r.value_rules = vr;
  }
  if (raw.url_rules !== undefined) {
    if (!isObj(raw.url_rules)) throw new PolicyError(`${where}: url_lint.url_rules must be an object`);
    const ur: NonNullable<UrlLintRules["url_rules"]> = {};
    for (const [k, v] of Object.entries(raw.url_rules)) {
      if (!["require_https", "no_spaces", "no_duplicate_params"].includes(k)) {
        throw new PolicyError(`${where}: unknown key(s): url_lint.url_rules.${k}`);
      }
      (ur as any)[k] = bool(v, `url_lint.url_rules.${k}`, where);
    }
    r.url_rules = ur;
  }
  if (raw.sources !== undefined) {
    const sources = strList(raw.sources, "url_lint.sources", where);
    const caseSensitive = r.value_rules?.case_sensitive_source ?? true;
    r.sources = caseSensitive ? sources : sources.map((s) => s.toLowerCase());
  }
  if (raw.source_medium_pairs !== undefined) {
    if (!isObj(raw.source_medium_pairs)) throw new PolicyError(`${where}: url_lint.source_medium_pairs must be an object`);
    const pairs: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw.source_medium_pairs)) {
      pairs[k] = strList(v, `url_lint.source_medium_pairs.${k}`, where);
    }
    r.source_medium_pairs = pairs;
  }
  if (raw.content_format !== undefined) {
    if (!isObj(raw.content_format)) throw new PolicyError(`${where}: url_lint.content_format must be an object`);
    const cf: NonNullable<UrlLintRules["content_format"]> = {};
    for (const [k, v] of Object.entries(raw.content_format)) {
      if (!["placement_types", "cta_styles", "funnel_stages"].includes(k)) {
        throw new PolicyError(`${where}: unknown key(s): url_lint.content_format.${k}`);
      }
      (cf as any)[k] = strList(v, `url_lint.content_format.${k}`, where);
    }
    r.content_format = cf;
  }
  if (raw.sf_src_cmpid !== undefined) {
    const s = raw.sf_src_cmpid;
    if (!isObj(s) || typeof s.pattern !== "string") {
      throw new PolicyError(`${where}: url_lint.sf_src_cmpid must be an object with a string pattern`);
    }
    try {
      new RegExp(s.pattern);
    } catch {
      throw new PolicyError(`${where}: url_lint.sf_src_cmpid.pattern is not a valid regular expression`);
    }
    r.sf_src_cmpid = { pattern: s.pattern, description: typeof s.description === "string" ? s.description : undefined };
  }
  return r;
}

function normalizeNameTokens(raw: unknown, where: string): NameTokenRules {
  if (!isObj(raw)) throw new PolicyError(`${where}: name_tokens must be an object`);
  checkKeys(raw, NAME_KEYS, where, "name_tokens.");
  const r: NameTokenRules = {};
  if (raw.timeframe !== undefined) r.timeframe = bool(raw.timeframe, "name_tokens.timeframe", where);
  if (raw.rtg !== undefined) r.rtg = bool(raw.rtg, "name_tokens.rtg", where);
  if (raw.max_name_length !== undefined) r.max_name_length = posInt(raw.max_name_length, "name_tokens.max_name_length", where);
  return r;
}

export function parseGuardPolicy(
  text: string,
  where = "write guard policy"
): { url_lint: UrlLintRules | null; name_tokens: NameTokenRules | null } {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (e: any) {
    throw new PolicyError(`${where}: not valid JSON (${e?.message ?? e})`);
  }
  if (!isObj(doc)) throw new PolicyError(`${where}: the top level must be an object`);
  checkKeys(doc, TOP_KEYS, where, "");
  return {
    url_lint: doc.url_lint === undefined ? null : normalizeUrlLintRules(doc.url_lint, where),
    name_tokens: doc.name_tokens === undefined ? null : normalizeNameTokens(doc.name_tokens, where),
  };
}

export function resolveGuardPolicy(folder: string | null | undefined): ResolvedGuardPolicy {
  const off: ResolvedGuardPolicy = { source: "default-off", path: null, url_lint: null, name_tokens: null };
  if (!folder) return off;
  const path = join(folder, GUARD_POLICY_RELATIVE_PATH);
  if (!existsSync(path)) return off;
  return { source: "policy-file", path, ...parseGuardPolicy(readFileSync(path, "utf-8"), path) };
}
