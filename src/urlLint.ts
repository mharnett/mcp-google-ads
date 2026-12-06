// URL lint for write tools that set a landing-page URL, a tracking template or
// a final URL suffix. Rules come from the client's write_guards.json
// (writeGuardPolicy.ts); with no policy file nothing here runs.
//
// The parameter checks are a port of the client's reference Python UTM
// linter; tests/fixtures/write-guards/url-lint.json pins both to the same
// error lists. On top of that sits a ValueTrack layer the Python linter never
// needed:
//
//   * every {macro} must be a documented ValueTrack parameter, a custom
//     parameter ({_name}) or listed in the policy's extra_macros. Google leaves
//     an unknown macro unreplaced, so it reaches reporting as literal text;
//   * a parameter whose value holds a macro is not checked against the
//     vocabulary: its value is only known at click time;
//   * a tracking template must carry an lpurl parameter, and the https rule
//     does not apply when it starts with one;
//   * a final URL suffix is a bare query string.

export interface UrlLintRules {
  required_params?: string[];
  sources?: string[];
  mediums?: string[];
  source_medium_pairs?: Record<string, string[]>;
  content_format?: { placement_types?: string[]; cta_styles?: string[]; funnel_stages?: string[] };
  sf_src_cmpid?: { pattern: string; description?: string };
  url_rules?: { require_https?: boolean; no_spaces?: boolean; no_duplicate_params?: boolean };
  value_rules?: { no_spaces?: boolean; case_sensitive_source?: boolean; case_sensitive_medium?: boolean };
  /** Max utm_campaign length (e.g. a CRM's 80-character campaign-name cap). */
  utm_campaign_max_length?: number;
  /** Extra macro names the client uses that are not in the ValueTrack list. */
  extra_macros?: string[];
}

export type UrlKind = "final_url" | "tracking_template" | "final_url_suffix";

/**
 * Google Ads ValueTrack parameters (lowercase). Conditional parameters
 * ({ifmobile:...}, {ifnotmobile:...}, {ifsearch:...}, {ifcontent:...}) and
 * custom parameters ({_name}) are matched by pattern, not listed here.
 */
export const VALUETRACK_MACROS: ReadonlySet<string> = new Set([
  "lpurl", "lpurl+2", "lpurl+3", "unescapedlpurl", "escapedlpurl", "escapedlpurl+2", "escapedlpurl+3",
  "campaignid", "adgroupid", "feeditemid", "extensionid", "targetid", "assetgroupid",
  "loc_interest_ms", "loc_physical_ms", "matchtype", "network", "device", "devicemodel",
  "gclid", "gbraid", "wbraid", "creative", "keyword", "placement", "target", "param1", "param2",
  "random", "adposition", "ignore", "adtype", "sourceid",
  "merchant_id", "product_channel", "product_id", "product_country", "product_language",
  "product_partition_id", "store",
]);

const LPURL_RE = /\{(lpurl(\+[23])?|unescapedlpurl|escapedlpurl(\+[23])?)\}/i;
const MACRO_RE = /\{([^{}]*)\}/g;

function isKnownMacro(name: string, extra: Set<string>): boolean {
  const n = name.trim().toLowerCase();
  if (VALUETRACK_MACROS.has(n) || extra.has(n)) return true;
  if (/^_[a-z0-9_]+$/.test(n)) return true; // custom parameter
  if (/^(ifmobile|ifnotmobile|ifsearch|ifcontent):/.test(n)) return true;
  return false;
}

function macroErrors(value: string, rules: UrlLintRules): string[] {
  const extra = new Set((rules.extra_macros ?? []).map((m) => m.toLowerCase()));
  const out: string[] = [];
  for (const m of value.matchAll(MACRO_RE)) {
    if (!isKnownMacro(m[1], extra)) {
      out.push(
        `{${m[1]}} is not a ValueTrack parameter: Google leaves it unreplaced, so it lands in the URL as ` +
          `literal text. Use a documented parameter (e.g. {creative}) or a custom parameter ({_name}).`
      );
    }
  }
  return out;
}

function unquote(s: string): string {
  const plus = s.replace(/\+/g, " ");
  try {
    return decodeURIComponent(plus);
  } catch {
    return plus;
  }
}

/** Python urllib.parse.parse_qsl(query, keep_blank_values=True). */
function parseQsl(query: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const part of query.split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? "" : part.slice(i + 1);
    out.push([unquote(k), unquote(v)]);
  }
  return out;
}

function queryOf(url: string): string {
  const noFrag = url.split("#", 1)[0];
  const i = noFrag.indexOf("?");
  return i < 0 ? "" : noFrag.slice(i + 1);
}

const hasMacro = (v: string) => v.includes("{");

function sorted(xs: Iterable<string>): string[] {
  return [...xs].sort();
}

function validateSource(source: string, rules: UrlLintRules): string[] {
  const allowed = rules.sources ?? [];
  if (allowed.length === 0) return [];
  const caseSensitive = rules.value_rules?.case_sensitive_source ?? true;
  const check = caseSensitive ? source : source.toLowerCase();
  if (allowed.includes(check)) return [];
  const close = allowed.filter((s) => s.startsWith(check.slice(0, 3)));
  let msg = `utm_source '${source}' is not in the allowed list`;
  if (close.length) msg += `. Did you mean: ${close.slice(0, 3).join(", ")}?`;
  return [msg];
}

function validateMedium(medium: string, rules: UrlLintRules): string[] {
  const allowed = rules.mediums ?? [];
  if (allowed.length === 0 || allowed.includes(medium)) return [];
  return [`utm_medium '${medium}' is not in the allowed list. Valid: ${sorted(allowed).join(", ")}`];
}

function validatePair(source: string, medium: string, rules: UrlLintRules): string[] {
  let pairs = rules.source_medium_pairs ?? {};
  if (Object.keys(pairs).length === 0) return [];
  const caseSensitive = rules.value_rules?.case_sensitive_source ?? true;
  const key = caseSensitive ? source : source.toLowerCase();
  if (!caseSensitive) pairs = Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k.toLowerCase(), v]));
  const allowed = pairs[key];
  if (!allowed || allowed.includes(medium)) return [];
  return [`utm_source '${source}' must pair with utm_medium ${allowed.map((m) => `'${m}'`).join(" or ")}; got '${medium}'`];
}

function validateContent(content: string, rules: UrlLintRules): string[] {
  const fmt = rules.content_format;
  if (!fmt) return [];
  const placements = new Set((fmt.placement_types ?? []).map((p) => p.toUpperCase()));
  const ctas = new Set((fmt.cta_styles ?? []).map((c) => c.toUpperCase()));
  const funnels = new Set((fmt.funnel_stages ?? []).map((f) => f.toUpperCase()));
  if (!content.includes("_")) return [];
  const parts = content.split("_");
  const errors: string[] = [];
  if (placements.size && !placements.has(parts[0].toUpperCase())) {
    errors.push(`utm_content placement type '${parts[0]}' not recognized. Valid: ${sorted(placements).join(", ")}`);
  }
  if (ctas.size && !ctas.has(parts[1].toUpperCase())) {
    errors.push(`utm_content CTA style '${parts[1]}' not recognized. Valid: ${sorted(ctas).join(", ")}`);
  }
  if (content.includes("__")) {
    const after = content.slice(content.indexOf("__") + 2);
    const funnel = after ? after.split("_").pop()!.toUpperCase() : "";
    if (funnels.size && funnel && !funnels.has(funnel)) {
      errors.push(`utm_content funnel stage '${funnel}' not recognized. Valid: ${sorted(funnels).join(", ")}`);
    }
  }
  return errors;
}

function validateSfcid(sfcid: string, rules: UrlLintRules): string[] {
  const s = rules.sf_src_cmpid;
  if (!s?.pattern) return [];
  if (new RegExp(`^(?:${s.pattern})`).test(sfcid)) return [];
  return [`sf_src_cmpid '${sfcid}' does not match expected format: ${s.description ?? s.pattern}`];
}

/** Port of the reference lint_params, skipping values only known at click time. */
function lintParams(params: Map<string, string>, rules: UrlLintRules): string[] {
  const errors: string[] = [];
  const get = (k: string) => (params.get(k) ?? "").trim();

  for (const p of rules.required_params ?? []) {
    if (!get(p)) errors.push(`Missing required parameter: ${p}`);
  }
  if (rules.value_rules?.no_spaces) {
    for (const [k, v] of params) {
      if (k.startsWith("utm_") && v.includes(" ") && !hasMacro(v)) errors.push(`${k} contains spaces: '${v}'`);
    }
  }
  const source = get("utm_source");
  const medium = get("utm_medium");
  if (source && !hasMacro(source)) errors.push(...validateSource(source, rules));
  if (medium && !hasMacro(medium)) errors.push(...validateMedium(medium, rules));
  if (source && medium && !hasMacro(source) && !hasMacro(medium)) errors.push(...validatePair(source, medium, rules));

  const campaign = get("utm_campaign");
  const max = rules.utm_campaign_max_length;
  if (campaign && max && !hasMacro(campaign)) {
    const len = [...campaign].length;
    if (len > max) errors.push(`utm_campaign: Campaign name exceeds ${max} characters (${len} chars): ${campaign}`);
  }
  const content = get("utm_content");
  if (content && !hasMacro(content)) errors.push(...validateContent(content, rules));
  const sfcid = get("sf_src_cmpid");
  if (sfcid && !hasMacro(sfcid)) errors.push(...validateSfcid(sfcid, rules));
  return errors;
}

/** Lint one URL-ish value. Returns error strings (empty = clean). */
export function lintUrl(value: string, kind: UrlKind, rules: UrlLintRules): string[] {
  const raw = String(value ?? "");
  if (!raw.trim()) return kind === "final_url" ? ["URL is empty"] : [];
  const url = raw.trim();
  const errors: string[] = [...macroErrors(url, rules)];
  const urlRules = rules.url_rules ?? {};

  let query: string;
  if (kind === "final_url_suffix") {
    if (urlRules.no_spaces && url.includes(" ")) errors.push("URL contains spaces");
    query = url.replace(/^\?/, "").split("#", 1)[0];
  } else {
    if (kind === "tracking_template" && !LPURL_RE.test(url)) {
      errors.push(
        "Tracking template has no {lpurl} parameter: Google requires {lpurl} (or {unescapedlpurl}, " +
          "{escapedlpurl}) so the click reaches the final URL."
      );
    }
    const startsWithMacro = kind === "tracking_template" && url.startsWith("{");
    if (urlRules.require_https && !startsWithMacro && !url.startsWith("https://")) {
      errors.push(`URL must use HTTPS: ${url.slice(0, 80)}`);
    }
    if (urlRules.no_spaces && url.includes(" ")) errors.push("URL contains spaces");
    query = queryOf(url);
  }

  const pairs = parseQsl(query);
  if (urlRules.no_duplicate_params) {
    const seen = new Set<string>();
    for (const [k] of pairs) {
      if (seen.has(k)) errors.push(`Duplicate parameter '${k}' in URL`);
      seen.add(k);
    }
  }
  const params = new Map<string, string>();
  for (const [k, v] of pairs) if (!params.has(k)) params.set(k, v);
  errors.push(...lintParams(params, rules));
  return errors;
}

export interface UrlField {
  /** Where the value came from, e.g. "final_urls[0]" or "tracking_url_template". */
  field: string;
  kind: UrlKind;
  value: string;
}

/**
 * Lint every URL-ish value of one write. Custom parameters passed in the
 * same call resolve their {_key} references first, so a template carrying
 * utm_campaign={_utmcampaign} is checked against the real value. Each finding
 * names its field and the value as given.
 */
export function lintUrlFields(
  fields: UrlField[],
  rules: UrlLintRules,
  customParams: Array<{ key: string; value: string }> = []
): string[] {
  const findings: string[] = [];
  const custom = new Map<string, string>();
  for (const p of customParams) {
    custom.set(String(p.key).toLowerCase(), String(p.value ?? ""));
    for (const e of macroErrors(String(p.value ?? ""), rules)) {
      findings.push(`url_custom_parameters.${p.key} (${p.value}): ${e}`);
    }
  }
  const substitute = (v: string) =>
    v.replace(/\{_([A-Za-z0-9_]+)\}/g, (m, key: string) => {
      const val = custom.get(key.toLowerCase());
      return val !== undefined && !hasMacro(val) ? val : m;
    });
  for (const f of fields) {
    for (const e of lintUrl(substitute(String(f.value ?? "")), f.kind, rules)) {
      findings.push(`${f.field} (${f.value}): ${e}`);
    }
  }
  return findings;
}
