/**
 * Editorial-policy warnings for google_ads_validate_ad.
 *
 * These rules pass at creation and fail in Google's review 24-48h later, so
 * the validator reports them as warnings, never as errors. Each case below is
 * taken from the example Google gives on the policy page the rule cites.
 */

import { describe, expect, it } from "vitest";

import {
  checkEditorialPolicy,
  DEFAULT_ACRONYMS,
  type EditorialInput,
  type EditorialWarning,
} from "./editorialWarnings.js";

const CLEAN: EditorialInput = {
  headlines: ["Buy Flowers Online", "Same Day Delivery", "Fresh Roses From Local Farms"],
  descriptions: [
    "Order fresh flowers today and get them delivered the same day.",
    "Hand-tied bouquets for birthdays, anniversaries and every occasion.",
  ],
  path1: "flowers",
  path2: "roses",
  final_urls: ["https://www.example.com/flowers"],
};

function warn(overrides: Partial<EditorialInput>): EditorialWarning[] {
  return checkEditorialPolicy({ ...CLEAN, ...overrides });
}

function checksFor(warnings: EditorialWarning[], field?: string): string[] {
  return warnings.filter((w) => field === undefined || w.field === field).map((w) => `${w.rule}/${w.check}`);
}

function headline(text: string, acronyms?: string[]): string[] {
  return checksFor(warn({ headlines: [text, ...CLEAN.headlines!.slice(1)], acronyms }), "headlines[0]");
}

function description(text: string): string[] {
  return checksFor(warn({ descriptions: [text, CLEAN.descriptions![1]] }), "descriptions[0]");
}

describe("checkEditorialPolicy: clean copy", () => {
  it("returns no warnings for copy that follows the editorial policy", () => {
    expect(checkEditorialPolicy(CLEAN)).toEqual([]);
  });

  it("allows standard symbols: ® ™ ©, a 5* rating, a conditions-apply asterisk, U.S.A., prices, 24/7", () => {
    expect(headline("Acme® Flowers™ © 2026")).toEqual([]);
    expect(headline("Stay at a 5* Hotel")).toEqual([]);
    expect(description("Free shipping on orders over $50.* Conditions apply.")).toEqual([]);
    expect(description("Shipping across the U.S.A. from $9.99, open 24/7, 1,000+ reviews.")).toEqual([]);
  });

  it("allows CamelCase brand names (YouTube, iPhone, LinkedIn, SaaS, McDonald's, DevOps)", () => {
    expect(headline("YouTube and iPhone Tips")).toEqual([]);
    expect(headline("LinkedIn SaaS for DevOps")).toEqual([]);
    expect(headline("McDonald's Gift Cards")).toEqual([]);
  });

  it("does not trip on dynamic insertion syntax", () => {
    expect(headline("{KeyWord:Fresh Flowers} Today")).toEqual([]);
    expect(headline("Flowers in {LOCATION(City):Your City}")).toEqual([]);
    expect(description("Sale ends in {COUNTDOWN(2026-12-31 23:59:00,5)}. Order now.")).toEqual([]);
  });
});

describe("punctuation and symbols (adspolicy/answer/14847994)", () => {
  it("warns on emoji", () => {
    expect(headline("Buy Flowers 🌹")).toContain("punctuation_and_symbols/emoji");
    expect(headline("Fast Delivery ✅")).toContain("punctuation_and_symbols/emoji");
  });

  it("warns on single-byte (half-width) katakana", () => {
    expect(headline("ﾌﾗﾜｰ 配達")).toContain("punctuation_and_symbols/half_width_katakana");
  });

  it("warns on invalid characters (zero-width, control, replacement)", () => {
    expect(headline("Buy​Flowers")).toContain("punctuation_and_symbols/invalid_character");
    expect(headline("Buy � Flowers")).toContain("punctuation_and_symbols/invalid_character");
  });

  it("warns on repeated punctuation (flowers!!)", () => {
    expect(headline("Buy flowers!!")).toContain("punctuation_and_symbols/repeated_punctuation");
    expect(headline("Need flowers?!")).toContain("punctuation_and_symbols/repeated_punctuation");
    expect(headline("Fresh flowers ## Today")).toContain("punctuation_and_symbols/repeated_punctuation");
  });

  it("warns on symbols or numbers used for letters (fl@wers, f1owers)", () => {
    expect(headline("Buy fl@wers")).toContain("punctuation_and_symbols/symbol_for_letter");
    expect(headline("Buy f1owers")).toContain("punctuation_and_symbols/symbol_for_letter");
  });

  it("does not treat B2B, M365 or an email-free sentence as symbol-for-letter", () => {
    expect(headline("B2B Flowers for M365 Teams")).toEqual([]);
  });

  it("warns on decorative asterisks and bullet points (*flowers*)", () => {
    expect(headline("Buy *flowers* Today")).toContain("punctuation_and_symbols/decorative_symbol");
    expect(headline("Roses • Tulips • Lilies")).toContain("punctuation_and_symbols/decorative_symbol");
  });

  it("warns on gimmicky dotted letters (F.L.O.W.E.R.S.)", () => {
    expect(headline("F.L.O.W.E.R.S. Today")).toContain("punctuation_and_symbols/gimmicky_symbols");
  });

  it("warns on non-standard superscripts", () => {
    expect(headline("Flowersᵀᴹ Delivered")).toContain("punctuation_and_symbols/nonstandard_superscript");
  });
});

describe("capitalization (adspolicy/answer/14848295)", () => {
  it("warns on all-caps words (FLOWERS)", () => {
    expect(headline("Buy FLOWERS Today")).toContain("capitalization/all_caps");
    expect(headline("FREE Delivery")).toContain("capitalization/all_caps");
  });

  it("warns on alternating caps (FlOwErS)", () => {
    expect(headline("Buy FlOwErS Today")).toContain("capitalization/alternating_caps");
  });

  it("allows the default acronyms, including DLP, DSPM and CASB", () => {
    expect(DEFAULT_ACRONYMS).toEqual(expect.arrayContaining(["DLP", "DSPM", "CASB", "ASAP"]));
    expect(headline("DLP, DSPM and CASB Tools")).toEqual([]);
  });

  it("allows coupon codes and model numbers that contain a digit", () => {
    expect(headline("Use Code SAVE20 Today")).toEqual([]);
  });

  it("extends the acronym allowlist per call", () => {
    expect(headline("ZTNA for Remote Teams")).toContain("capitalization/all_caps");
    expect(headline("ZTNA for Remote Teams", ["ZTNA"])).toEqual([]);
    expect(headline("ztna for Remote Teams")).toEqual([]);
  });

  it("extends the allowlist case-insensitively and for brand terms with odd casing", () => {
    expect(headline("Write in LaTeX Today")).toContain("capitalization/alternating_caps");
    expect(headline("Write in LaTeX Today", ["latex"])).toEqual([]);
  });
});

describe("unacceptable spacing (adspolicy/answer/14848500)", () => {
  it("warns on a missing space after punctuation (Sale,buy flowers)", () => {
    expect(headline("Sale,buy flowers")).toContain("unacceptable_spacing/missing_space");
  });

  it("warns on extra spaces, including leading and trailing", () => {
    expect(headline("Buy  Flowers")).toContain("unacceptable_spacing/extra_space");
    expect(headline(" Buy Flowers")).toContain("unacceptable_spacing/extra_space");
    expect(headline("Buy Flowers ")).toContain("unacceptable_spacing/extra_space");
  });

  it("warns on spaced-out letters (f l o w e r s)", () => {
    expect(headline("Buy f l o w e r s")).toContain("unacceptable_spacing/spaced_letters");
    expect(headline("Buy f r e e Roses")).toEqual(["unacceptable_spacing/spaced_letters"]);
  });

  it("names the whole run-together word in the missing-space message", () => {
    const [w] = warn({ headlines: ["Sale,buy flowers", ...CLEAN.headlines!.slice(1)] });
    expect(w.message).toContain('"Sale,buy"');
  });

  it("does not flag 1,000 or a decimal", () => {
    expect(description("Over 1,000 bouquets from $9.99 shipped every day.")).toEqual([]);
  });
});

describe("phone number in ad text (adspolicy/answer/14848200)", () => {
  it.each([
    "Call 1-800-123-4567",
    "Call (415) 555-0134",
    "Call 415.555.0134",
    "Call +44 20 7946 0958",
    "Call 1-800-FLOWERS",
  ])("warns on %s", (text) => {
    expect(description(`${text} to order fresh flowers.`)).toContain("phone_number_in_ad_text/phone_number");
  });

  it("does not flag years, prices or counts", () => {
    expect(description("Since 1998. Over 250,000 orders from $19.99 in 2025-2026.")).toEqual([]);
  });
});

describe("repetition (adspolicy/answer/14848296)", () => {
  it("warns on a duplicate asset across headlines, case and spacing ignored", () => {
    const warnings = warn({ headlines: ["Buy Flowers Online", "Same Day Delivery", "buy flowers online."] });
    expect(checksFor(warnings, "headlines[2]")).toContain("repetition/duplicate_asset");
    expect(checksFor(warnings, "headlines[0]")).toEqual([]);
  });

  it("warns on a duplicate between a headline and a description", () => {
    const warnings = warn({ descriptions: ["Same Day Delivery", CLEAN.descriptions![1]] });
    expect(checksFor(warnings, "descriptions[0]")).toContain("repetition/duplicate_asset");
  });

  it("warns on a word repeated back to back (Buy buy)", () => {
    expect(headline("Buy Buy Flowers")).toContain("repetition/repeated_word");
  });

  it("warns on a phrase repeated within one asset", () => {
    expect(description("Fresh flowers delivered. Fresh flowers for every occasion.")).toContain(
      "repetition/repeated_phrase",
    );
  });

  it("warns when one headline is repeated inside another", () => {
    const warnings = warn({ headlines: ["Buy Flowers", "Buy Flowers Online Today", "Same Day Delivery"] });
    expect(checksFor(warnings, "headlines[1]")).toContain("repetition/phrase_across_assets");
  });

  it("warns on identical display paths", () => {
    expect(checksFor(warn({ path1: "flowers", path2: "Flowers" }), "path2")).toContain("repetition/duplicate_asset");
  });
});

describe("style and spelling (adspolicy/answer/14848297)", () => {
  it("warns on numbered lists", () => {
    expect(description("1. Pick a bouquet 2. Choose a date 3. We deliver")).toContain(
      "style_and_spelling/list_formatting",
    );
  });

  it("warns on a generic call to action (click here)", () => {
    expect(headline("Click Here for Flowers")).toContain("style_and_spelling/generic_call_to_action");
  });
});

describe("unacceptable URL (adspolicy/answer/16428930)", () => {
  it.each(["flow!ers", "flow*ers", "#flowers", "fresh_roses", "@flowers", "red roses"])(
    "warns on display path %s",
    (path) => {
      expect(checksFor(warn({ path1: path }), "path1")).toContain("unacceptable_url/display_path_character");
    },
  );

  it("allows letters, digits, hyphens and non-Latin letters in a path", () => {
    expect(checksFor(warn({ path1: "red-roses-24", path2: "flores" }))).toEqual([]);
    expect(checksFor(warn({ path1: "花", path2: "über" }))).toEqual([]);
  });

  it("warns when the final URL is an IP address (the display URL would be the IP)", () => {
    expect(checksFor(warn({ final_urls: ["http://123.45.67.89/flowers"] }), "final_urls[0]")).toContain(
      "unacceptable_url/ip_address",
    );
  });
});

describe("destination mismatch (adspolicy/answer/16428020)", () => {
  it("warns when final URLs point at different domains", () => {
    const warnings = warn({ final_urls: ["https://www.example.com/a", "https://example.org/b"] });
    expect(checksFor(warnings, "final_urls")).toContain("destination_mismatch/final_url_domains");
  });

  it("treats www and the bare domain as the same domain", () => {
    expect(warn({ final_urls: ["https://www.example.com/a", "https://example.com/b"] })).toEqual([]);
  });

  it("warns when a display path reads as a different domain", () => {
    expect(checksFor(warn({ path1: "other.com" }), "path1")).toContain("destination_mismatch/path_domain");
    expect(checksFor(warn({ path1: "example.com" }), "path1")).not.toContain("destination_mismatch/path_domain");
  });
});

describe("warnings never change the copy", () => {
  it("reports the exact input text and leaves the input untouched", () => {
    const input: EditorialInput = {
      ...CLEAN,
      headlines: ["Buy FLOWERS!! 🌹", "Same Day Delivery", "Fresh Roses From Local Farms"],
    };
    const frozen = JSON.parse(JSON.stringify(input));
    const warnings = checkEditorialPolicy(input);
    expect(input).toEqual(frozen);
    expect(warnings.length).toBeGreaterThan(0);
    for (const w of warnings.filter((x) => x.field === "headlines[0]")) {
      expect(w.text).toBe("Buy FLOWERS!! 🌹");
    }
  });

  it("gives every warning the same shape, with a Google policy URL", () => {
    const warnings = warn({ headlines: ["Buy FLOWERS!! 🌹", "Call 1-800-123-4567", "Buy  Flowers"] });
    expect(warnings.length).toBeGreaterThanOrEqual(5);
    for (const w of warnings) {
      expect(Object.keys(w).sort()).toEqual(["check", "field", "message", "policy_url", "rule", "text"]);
      expect(w.policy_url).toMatch(/^https:\/\/support\.google\.com\/adspolicy\/answer\/\d+$/);
      expect(w.message.length).toBeGreaterThan(10);
    }
  });
});
