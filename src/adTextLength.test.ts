import { describe, it, expect } from "vitest";

import { googleAdsTextLength } from "./adTextLength.js";

// Google: "Every character in a double width language like Korean, Japanese,
// or Chinese counts as 2 characters."
// https://support.google.com/google-ads/answer/7684791
describe("googleAdsTextLength", () => {
  it("counts plain ASCII as 1 per character", () => {
    expect(googleAdsTextLength("Hello world")).toBe(11);
    expect(googleAdsTextLength("")).toBe(0);
  });

  it("counts Chinese ideographs as 2", () => {
    expect(googleAdsTextLength("数据安全")).toBe(8);
  });

  it("counts Japanese hiragana and full-width katakana as 2", () => {
    expect(googleAdsTextLength("ひらがな")).toBe(8);
    expect(googleAdsTextLength("カタカナ")).toBe(8);
  });

  it("counts Korean Hangul syllables as 2", () => {
    expect(googleAdsTextLength("한국어")).toBe(6);
  });

  it("counts ideographic punctuation, the ideographic space and full-width forms as 2", () => {
    expect(googleAdsTextLength("。、")).toBe(4);
    expect(googleAdsTextLength("　")).toBe(2);
    expect(googleAdsTextLength("ＡＢＣ１")).toBe(8);
  });

  it("counts CJK Extension B (outside the BMP) as 2, not 4", () => {
    expect(googleAdsTextLength("\u{20000}")).toBe(2);
  });

  it("counts half-width katakana as 1", () => {
    expect(googleAdsTextLength("ｱｲｳ")).toBe(3);
  });

  it("counts mixed-width text per character", () => {
    expect(googleAdsTextLength("DLP 数据")).toBe(8);
  });

  it("counts accented Latin as 1 whether precomposed or decomposed", () => {
    expect(googleAdsTextLength("Café")).toBe(4);
    expect(googleAdsTextLength("Cafe\u0301")).toBe(4);
    expect(googleAdsTextLength("Ünïcödé")).toBe(7);
  });

  it("counts ® © ™ as 1 (common in ad copy; not emoji)", () => {
    expect(googleAdsTextLength("Acme® Data© DLP™")).toBe(16);
  });

  it("counts emoji as 2 (conservative; Google does not document emoji counting)", () => {
    expect(googleAdsTextLength("🚀")).toBe(2);
    expect(googleAdsTextLength("Go 🚀")).toBe(5);
  });
});
