/**
 * Google Ads editorial-policy checks for responsive search ad copy.
 *
 * validateRsa.ts holds the rules that fail at creation (lengths, counts,
 * paths, labels). The rules here pass creation and are enforced in Google's
 * ad review a day or two later, when the ad is disapproved. They are
 * heuristics over prose, so they are reported as WARNINGS and never block:
 * Google grants exceptions on review (brand names, trademarks, coupon codes),
 * and a pattern match can't see those.
 *
 * Every warning carries the copy exactly as the caller sent it. Nothing here
 * truncates, trims or rewrites ad text; the checks run on a rendered copy
 * (dynamic insertions replaced by their default text) and report the original.
 *
 * Policy sources (each rule below cites its page):
 *   Editorial policy                https://support.google.com/adspolicy/answer/6021546
 *   Capitalization                  https://support.google.com/adspolicy/answer/14848295
 *   Punctuation and symbols         https://support.google.com/adspolicy/answer/14847994
 *   Repetition                      https://support.google.com/adspolicy/answer/14848296
 *   Unacceptable spacing            https://support.google.com/adspolicy/answer/14848500
 *   Phone number in ad text         https://support.google.com/adspolicy/answer/14848200
 *   Style and spelling              https://support.google.com/adspolicy/answer/14848297
 *   Unacceptable URL                https://support.google.com/adspolicy/answer/16428930
 *   Destination mismatch            https://support.google.com/adspolicy/answer/16428020
 */

export interface EditorialInput {
  headlines?: string[];
  descriptions?: string[];
  path1?: string;
  path2?: string;
  final_urls?: string[];
  /**
   * Extra acronyms or brand terms with non-standard capitalization to exempt
   * from the capitalization check, on top of DEFAULT_ACRONYMS. Compared
   * case-insensitively.
   */
  acronyms?: string[];
}

export type EditorialRule =
  | "capitalization"
  | "punctuation_and_symbols"
  | "repetition"
  | "unacceptable_spacing"
  | "phone_number_in_ad_text"
  | "style_and_spelling"
  | "unacceptable_url"
  | "destination_mismatch";

export interface EditorialWarning {
  /** Google's policy name. */
  rule: EditorialRule;
  /** Which check inside that policy fired, e.g. "all_caps", "emoji". */
  check: string;
  /** Input field: "headlines[0]", "descriptions[2]", "path1", "final_urls[0]", "final_urls". */
  field: string;
  /** The field's text exactly as sent. */
  text: string;
  message: string;
  policy_url: string;
}

export const POLICY_URLS: Record<EditorialRule, string> = {
  capitalization: "https://support.google.com/adspolicy/answer/14848295",
  punctuation_and_symbols: "https://support.google.com/adspolicy/answer/14847994",
  repetition: "https://support.google.com/adspolicy/answer/14848296",
  unacceptable_spacing: "https://support.google.com/adspolicy/answer/14848500",
  phone_number_in_ad_text: "https://support.google.com/adspolicy/answer/14848200",
  style_and_spelling: "https://support.google.com/adspolicy/answer/14848297",
  unacceptable_url: "https://support.google.com/adspolicy/answer/16428930",
  destination_mismatch: "https://support.google.com/adspolicy/answer/16428020",
};

/**
 * All-caps words that are standard abbreviations, not gimmicky capitals.
 * Capitalization page: "Common abbreviations, such as ASAP" are allowed.
 * Words of fewer than 3 letters (AI, IT, US) and words containing a digit
 * (B2B, M365, coupon codes like SAVE20) are never flagged, so they need no
 * entry. Extend per call with EditorialInput.acronyms.
 */
export const DEFAULT_ACRONYMS: readonly string[] = [
  "DLP", "DSPM", "CASB",
  "ASAP", "FAQ", "ROI", "KPI", "CEO", "CFO", "CIO", "CISO", "CTO", "CMO",
  "API", "SDK", "CRM", "ERP", "SEO", "SEM", "PPC", "SMS", "PDF", "URL",
  "USA", "USD", "EUR", "GBP", "LLC", "INC",
  "SASE", "SSE", "ZTA", "SWG", "FWAAS", "CNAPP", "CSPM", "SIEM", "SOAR", "SOC",
  "XDR", "EDR", "MDR", "NDR", "IAM", "PAM", "MFA", "SSO", "VPN", "DNS",
  "AWS", "GCP", "GDPR", "HIPAA", "PCI", "CMMC", "FedRAMP",
];

// ── Rendering ────────────────────────────────────────────────────────────────

// Dynamic insertions render as their default text; the rest (bare customizers,
// countdowns, IF functions) render as a neutral word so their syntax ({ : , ( })
// doesn't read as punctuation or spacing problems.
const INSERT_WITH_DEFAULT = /\{(?:KeyWord|Keyword|keyword|KEYWORD|CUSTOMIZER\.[^:}]+|LOCATION\s*\([^(){}]*\))\s*:([^}]*)\}/g;
const ANY_OTHER_INSERT = /\{[^{}]*\}/g;

function render(text: string): string {
  return text.replace(INSERT_WITH_DEFAULT, "$1").replace(ANY_OTHER_INSERT, "Value");
}

// ── Punctuation and symbols (https://support.google.com/adspolicy/answer/14847994) ──
// "Invalid or unsupported characters, including emoji"; "Single-byte katakana";
// "Repeated punctuation or symbols, like flowers!!"; "Symbols, numbers, and
// letters that don't adhere to their true meaning or purpose, like f1owers or
// fl@wers"; "Non-standard use of superscripts"; "Non-standard symbols or
// characters like bullet points or asterisks, like *flowers*"; "Excessive or
// gimmicky use of numbers, symbols, or punctuation, like F.L.O.W.E.R.S.".
// Allowed: an asterisk for a star rating ("5* hotel") or to mark that
// conditions apply.

// Bullets and list markers. Style and spelling also disallows "Ads that use
// bullet points or numbered lists" (https://support.google.com/adspolicy/answer/14848297).
const BULLETS = /[•●◦▪▫■□►▶◆◇★☆✓✔✗✘➤➔⇒→·‣⁃]/gu;
// Emoji. ® © ™ are Extended_Pictographic but standard in ad copy, and bullet
// symbols are reported once, as decorative_symbol.
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu;
const EMOJI_ALLOWED = new Set(["©", "®", "™"]);
const HALF_WIDTH_KATAKANA = /[｡-ﾟ]/g;
// Control, private-use and unassigned code points, lone surrogates, zero-width
// characters, the emoji variation selector and the replacement character.
const INVALID = /[\p{Cc}\p{Co}\p{Cn}\p{Cs}​-‍⁠️﻿�]/gu;
// "!!", "?!", "##", "--", ".." (a three-dot ellipsis is left alone).
const REPEATED_PUNCTUATION = /[!?]{2,}|([*#@$%^&~=+_|/\\,;:-])\1+|(?<!\.)\.\.(?!\.)|\.{4,}/g;
// A symbol between letters ("fl@wers", "Micro$oft"), or a digit that stands for
// a letter inside a lowercase word ("f1owers"). Product codes keep their capitals
// (B2B, M365) and don't match.
const SYMBOL_FOR_LETTER = /\p{L}[@$|]\p{L}|\p{Ll}[013457]\p{Ll}{2,}/gu;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
// Modifier-letter and superscript blocks (ᵀᴹ, ⁿ). ² ³ ¹ for units are left alone.
const SUPERSCRIPT = /[ᴬ-ᵪ⁰ⁱ⁴-ₜ]/gu;
// Asterisks wrapping text: "*flowers*".
const WRAPPING_ASTERISKS = /\*[^\s*][^*]*\*/g;
// Four or more letters each followed by a dot: "F.L.O.W.E.R.S." (U.S.A. has three).
const DOTTED_LETTERS = /(?<![\p{L}.])(?:\p{L}\.){3,}\p{L}/gu;

// ── Unacceptable spacing (https://support.google.com/adspolicy/answer/14848500) ──
// "Omitting a space or adding extra spaces", e.g. "Sale,buy flowers";
// "Excessive or gimmicky use of spacing", e.g. "f l o w e r s".
// Not checked: run-together words ("buyflowershere") need a dictionary.
const MISSING_SPACE = /\S*(?:\p{L}[,;!?]\p{L}|\p{Ll}\.\p{Lu}\p{Ll})\S*/gu;
const EXTRA_SPACE = /\S\s{2,}\S|^\s|\s$/u;
const SPACED_LETTERS = /(?<!\S)(?:\p{L}\s){3,}\p{L}(?!\p{L})/gu;

// ── Phone number in ad text (https://support.google.com/adspolicy/answer/14848200) ──
// "Entering a phone number in ad text", e.g. "Call 1-800-123-4567". A vanity
// number that is the company name ("1-800-EXAMPLE") needs a review, so it warns too.
const PHONE_PATTERNS: RegExp[] = [
  // North American: 1-800-123-4567, (415) 555-0134, 415.555.0134
  /(?<![\d$.,])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\d,])/g,
  // Vanity toll-free: 1-800-FLOWERS, 888-GET-ROSE
  /(?<![\p{L}\d])1?[\s.-]?8(?:00|33|44|55|66|77|88)[\s.-][A-Z0-9]{3}[\s.-]?[A-Z0-9]{3,4}(?![\p{L}\d])/gu,
  // International with a leading +: +44 20 7946 0958
  /\+\d{1,3}(?:[\s.-]?\(?\d{1,4}\)?){2,5}/g,
  // National trunk prefix 0: 020 7946 0958, 0800 123 4567
  /(?<![\d,.$])0\d{2,4}[\s-]\d{3,4}[\s-]?\d{3,4}(?![\d,])/g,
];

// ── Capitalization (https://support.google.com/adspolicy/answer/14848295) ──
// "Excessive or gimmicky use of capitalization", e.g. "FLOWERS", "FlOwErS".
// Exceptions: common abbreviations ("ASAP"), coupon codes, and brand, trademark
// and product names (by review) -- hence the acronym allowlist.
const WORD = /[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu;

function isUpper(ch: string): boolean {
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}
function isLower(ch: string): boolean {
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase();
}

/**
 * True when two neighbouring letters each differ in case from both of their
 * own neighbours: "FlOwErS", "FrEe". CamelCase brand names (YouTube, LinkedIn,
 * DevSecOps, iPhone) have isolated case changes, not adjacent ones. A leading
 * "Mc"/"Mac" (McDonald's) is skipped.
 */
function hasAlternatingCaps(word: string): boolean {
  const letters = [...word.replace(/^Ma?c(?=\p{Lu})/u, "")].filter((c) => isUpper(c) || isLower(c));
  let previousIsland = false;
  for (let i = 1; i < letters.length - 1; i++) {
    const island =
      (isUpper(letters[i]) && isLower(letters[i - 1]) && isLower(letters[i + 1])) ||
      (isLower(letters[i]) && isUpper(letters[i - 1]) && isUpper(letters[i + 1]));
    if (island && previousIsland) return true;
    previousIsland = island;
  }
  return false;
}

// ── Repetition (https://support.google.com/adspolicy/answer/14848296) ──
// "Non-standard, gimmicky, or unnecessary repetition of names, words, or
// phrases" and "Asset text that repeats words or phrases within the same asset
// or another asset in the same ad group, campaign, or account". This checks the
// ad's own assets; other ads in the ad group or account aren't visible here.
const STOPWORDS = new Set([
  "a", "an", "and", "the", "of", "to", "for", "in", "on", "with", "your", "you", "our", "we",
  "is", "are", "at", "by", "from", "or", "it", "this", "that", "be", "as", "get", "all",
]);

function words(text: string): string[] {
  return (text.match(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu) ?? []).map((w) => w.toLowerCase());
}

function normaliseAsset(text: string): string {
  return words(text).join(" ");
}

// ── Style and spelling (https://support.google.com/adspolicy/answer/14848297) ──
// "Ads that use bullet points or numbered lists"; "Ads that contain a generic
// call to action like 'click here' that could apply to any ad". Spelling and
// grammar aren't checked.
const NUMBERED_LIST = /^\s*\d{1,2}[.)]\s+\S|(?<=\s)\d{1,2}[.)]\s+\S.*?\s\d{1,2}[.)]\s+\S/u;
const GENERIC_CTA = /\bclick here\b/i;

// ── Unacceptable URL (https://support.google.com/adspolicy/answer/16428930) ──
// "Display URLs that use unacceptable characters", e.g. "!, *, #, _, @"
// (non-exhaustive); "Ads that use an IP address as the display URL". The RSA
// display URL is the final URL's domain plus path1/path2, so the paths are
// checked for characters and the final URL's host for an IP address. Anything
// but letters, marks, digits, hyphens and dots warns.
const PATH_BAD_CHARS = /[^\p{L}\p{M}\p{N}.-]/gu;
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// ── Destination mismatch (https://support.google.com/adspolicy/answer/16428020) ──
// "The domain or domain extension in the display URL doesn't match the final
// and mobile URLs where users are taken to." The RSA display domain is taken
// from the final URL, so a mismatch shows up as final URLs on different domains,
// or a display path that reads as a different domain ("example.com/other.com").
const DOMAIN_LIKE = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/u;

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function siteOf(host: string): string {
  return host.replace(/^www\./, "");
}

// ── Checks ───────────────────────────────────────────────────────────────────

interface TextField {
  field: string;
  text: string;
  rendered: string;
  kind: "headline" | "description";
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function quoteList(values: string[]): string {
  return unique(values)
    .map((v) => JSON.stringify(v))
    .join(", ");
}

function matches(re: RegExp, text: string): string[] {
  return [...text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))].map(
    (m) => m[0],
  );
}

export function checkEditorialPolicy(input: EditorialInput): EditorialWarning[] {
  const warnings: EditorialWarning[] = [];
  const add = (rule: EditorialRule, check: string, field: string, text: string, message: string) =>
    warnings.push({ rule, check, field, text, message, policy_url: POLICY_URLS[rule] });

  const allow = new Set([...DEFAULT_ACRONYMS, ...(input.acronyms ?? [])].map((a) => a.trim().toUpperCase()));

  const textFields: TextField[] = [
    ...(input.headlines ?? []).map((text, i) => ({ field: `headlines[${i}]`, text, kind: "headline" as const })),
    ...(input.descriptions ?? []).map((text, i) => ({
      field: `descriptions[${i}]`,
      text,
      kind: "description" as const,
    })),
  ]
    .filter((f) => typeof f.text === "string")
    .map((f) => ({ ...f, rendered: render(f.text) }));

  for (const { field, text, rendered } of textFields) {
    // Punctuation and symbols
    const emoji = matches(EMOJI, rendered).filter((c) => !EMOJI_ALLOWED.has(c) && !matches(BULLETS, c).length);
    if (emoji.length) {
      add("punctuation_and_symbols", "emoji", field, text, `Emoji aren't supported in ad text: ${quoteList(emoji)}.`);
    }
    const katakana = matches(HALF_WIDTH_KATAKANA, rendered);
    if (katakana.length) {
      add(
        "punctuation_and_symbols",
        "half_width_katakana",
        field,
        text,
        `Single-byte (half-width) katakana isn't supported: ${quoteList(katakana)}. Use full-width katakana.`,
      );
    }
    const invalid = matches(INVALID, rendered);
    if (invalid.length) {
      const codes = unique(invalid.map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`));
      add(
        "punctuation_and_symbols",
        "invalid_character",
        field,
        text,
        `Invalid or unsupported character(s): ${codes.join(", ")} (invisible or control characters).`,
      );
    }
    const repeated = matches(REPEATED_PUNCTUATION, rendered);
    if (repeated.length) {
      add(
        "punctuation_and_symbols",
        "repeated_punctuation",
        field,
        text,
        `Repeated punctuation or symbols: ${quoteList(repeated)}.`,
      );
    }
    const withoutEmails = rendered.replace(EMAIL, " ");
    const symbolForLetter = matches(SYMBOL_FOR_LETTER, withoutEmails);
    if (symbolForLetter.length) {
      add(
        "punctuation_and_symbols",
        "symbol_for_letter",
        field,
        text,
        `Symbol or number used in place of a letter: ${quoteList(symbolForLetter)}.`,
      );
    }
    const superscripts = matches(SUPERSCRIPT, rendered);
    if (superscripts.length) {
      add(
        "punctuation_and_symbols",
        "nonstandard_superscript",
        field,
        text,
        `Non-standard superscript characters: ${quoteList(superscripts)}.`,
      );
    }
    const decorative = [...matches(BULLETS, rendered), ...matches(WRAPPING_ASTERISKS, rendered)];
    if (decorative.length) {
      add(
        "punctuation_and_symbols",
        "decorative_symbol",
        field,
        text,
        `Bullet points or decorative asterisks: ${quoteList(decorative)}.`,
      );
    }
    const dotted = matches(DOTTED_LETTERS, rendered);
    if (dotted.length) {
      add(
        "punctuation_and_symbols",
        "gimmicky_symbols",
        field,
        text,
        `Gimmicky punctuation between letters: ${quoteList(dotted)}.`,
      );
    }

    // Capitalization
    const tokens = matches(WORD, rendered).map((w) => w.replace(/['’]s$/i, ""));
    const allCaps = tokens.filter(
      (w) =>
        !/\p{N}/u.test(w) &&
        [...w].filter((c) => isUpper(c)).length >= 3 &&
        ![...w].some((c) => isLower(c)) &&
        !allow.has(w.toUpperCase()),
    );
    if (allCaps.length) {
      add(
        "capitalization",
        "all_caps",
        field,
        text,
        `All-caps word(s): ${quoteList(allCaps)}. If this is an acronym or brand name, pass it in acronyms to skip this warning.`,
      );
    }
    const alternating = tokens.filter((w) => hasAlternatingCaps(w) && !allow.has(w.toUpperCase()));
    if (alternating.length) {
      add(
        "capitalization",
        "alternating_caps",
        field,
        text,
        `Gimmicky mixed capitals: ${quoteList(alternating)}. If this is a brand name, pass it in acronyms to skip this warning.`,
      );
    }

    // Unacceptable spacing
    const missing = matches(MISSING_SPACE, rendered);
    if (missing.length) {
      add("unacceptable_spacing", "missing_space", field, text, `Missing space after punctuation: ${quoteList(missing)}.`);
    }
    if (EXTRA_SPACE.test(rendered)) {
      add("unacceptable_spacing", "extra_space", field, text, "Extra spaces (double, leading or trailing).");
    }
    const spaced = matches(SPACED_LETTERS, rendered);
    if (spaced.length) {
      add("unacceptable_spacing", "spaced_letters", field, text, `Spaced-out letters: ${quoteList(spaced)}.`);
    }

    // Phone number in ad text
    const phones = PHONE_PATTERNS.flatMap((re) => matches(re, rendered)).filter(
      (m) => m.replace(/[^\p{L}\p{N}]/gu, "").length >= 7,
    );
    if (phones.length) {
      add(
        "phone_number_in_ad_text",
        "phone_number",
        field,
        text,
        `Phone number in ad text: ${quoteList(phones.map((p) => p.trim()))}. Use a call asset instead.`,
      );
    }

    // Repetition within the asset
    const ws = words(rendered);
    const backToBack = ws.filter((w, i) => i > 0 && w === ws[i - 1] && w.length > 1 && /\p{L}/u.test(w));
    if (backToBack.length) {
      add("repetition", "repeated_word", field, text, `Word repeated back to back: ${quoteList(backToBack)}.`);
    }
    const bigramCounts = new Map<string, number>();
    for (let i = 0; i < ws.length - 1; i++) {
      if (STOPWORDS.has(ws[i]) && STOPWORDS.has(ws[i + 1])) continue;
      if (ws[i] === ws[i + 1]) continue;
      const bigram = `${ws[i]} ${ws[i + 1]}`;
      bigramCounts.set(bigram, (bigramCounts.get(bigram) ?? 0) + 1);
    }
    const wordCounts = new Map<string, number>();
    for (const w of ws) {
      if (!STOPWORDS.has(w) && /\p{L}/u.test(w)) wordCounts.set(w, (wordCounts.get(w) ?? 0) + 1);
    }
    const repeatedPhrases = [
      ...[...bigramCounts].filter(([, n]) => n >= 2).map(([p]) => p),
      ...[...wordCounts].filter(([, n]) => n >= 3).map(([w]) => w),
    ];
    if (repeatedPhrases.length) {
      add(
        "repetition",
        "repeated_phrase",
        field,
        text,
        `Word or phrase repeated within this asset: ${quoteList(repeatedPhrases)}.`,
      );
    }

    // Style and spelling
    if (NUMBERED_LIST.test(rendered)) {
      add("style_and_spelling", "list_formatting", field, text, "Numbered list formatting in ad text.");
    }
    if (GENERIC_CTA.test(rendered)) {
      add(
        "style_and_spelling",
        "generic_call_to_action",
        field,
        text,
        'Generic call to action ("click here") that could apply to any ad.',
      );
    }
  }

  // Repetition across assets: the same text twice, and (for headlines, which
  // serve side by side) one headline repeated inside another.
  const seen = new Map<string, string>();
  for (const { field, text, rendered } of textFields) {
    const key = normaliseAsset(rendered);
    if (!key) continue;
    const first = seen.get(key);
    if (first) {
      add("repetition", "duplicate_asset", field, text, `Same text as ${first}.`);
    } else {
      seen.set(key, field);
    }
  }
  const headlines = textFields.filter((f) => f.kind === "headline");
  for (const outer of headlines) {
    const outerKey = ` ${normaliseAsset(outer.rendered)} `;
    const contained = headlines.filter((inner) => {
      const innerKey = normaliseAsset(inner.rendered);
      return (
        inner !== outer &&
        innerKey.split(" ").length >= 2 &&
        outerKey.trim() !== innerKey &&
        outerKey.includes(` ${innerKey} `)
      );
    });
    if (contained.length) {
      add(
        "repetition",
        "phrase_across_assets",
        outer.field,
        outer.text,
        `Repeats the whole of ${contained.map((c) => c.field).join(", ")}; served together, the ad shows that phrase twice.`,
      );
    }
  }

  // Display URL: paths
  const finalHosts = (input.final_urls ?? []).map((u) => (typeof u === "string" ? hostOf(u) : undefined));
  const finalSites = unique(finalHosts.filter((h): h is string => !!h).map(siteOf));
  const pathFields = (["path1", "path2"] as const)
    .map((field) => ({ field, text: input[field] }))
    .filter((p): p is { field: "path1" | "path2"; text: string } => typeof p.text === "string" && p.text.trim() !== "");
  for (const { field, text } of pathFields) {
    const rendered = render(text);
    const bad = matches(PATH_BAD_CHARS, rendered);
    if (bad.length) {
      add(
        "unacceptable_url",
        "display_path_character",
        field,
        text,
        `Display path has character(s) Google may treat as unacceptable in a display URL: ${quoteList(bad)}. Use letters, digits and hyphens.`,
      );
    }
    const domain = rendered.match(DOMAIN_LIKE)?.[0]?.toLowerCase();
    if (domain && !finalSites.some((site) => siteOf(domain) === site)) {
      add(
        "destination_mismatch",
        "path_domain",
        field,
        text,
        `Display path reads as the domain ${JSON.stringify(domain)}, which isn't the final URL's domain${finalSites.length ? ` (${finalSites.join(", ")})` : ""}.`,
      );
    }
  }
  if (pathFields.length === 2 && normaliseAsset(pathFields[0].text) === normaliseAsset(pathFields[1].text)) {
    add("repetition", "duplicate_asset", "path2", pathFields[1].text, "Same text as path1.");
  }

  // Display URL: final URL host
  finalHosts.forEach((host, i) => {
    if (host && (IPV4_HOST.test(host) || host.startsWith("["))) {
      add(
        "unacceptable_url",
        "ip_address",
        `final_urls[${i}]`,
        input.final_urls![i],
        `Final URL host is an IP address (${host}), so the display URL would be an IP address.`,
      );
    }
  });
  if (finalSites.length > 1) {
    add(
      "destination_mismatch",
      "final_url_domains",
      "final_urls",
      (input.final_urls ?? []).join(" "),
      `Final URLs are on different domains (${finalSites.join(", ")}); the display URL shows only one of them.`,
    );
  }

  return warnings;
}
