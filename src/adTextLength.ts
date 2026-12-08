/**
 * Length of ad text as Google Ads counts it against character limits.
 *
 * Google: "Every character in a double width language like Korean, Japanese,
 * or Chinese counts as 2 characters."
 * https://support.google.com/google-ads/answer/7684791
 *
 * Rules applied here:
 *   - Text is NFC-normalised first, so "e" + combining acute counts like "é" (1).
 *   - Each code point in a double-width block (Unicode East Asian Wide /
 *     Fullwidth: CJK ideographs, kana, Hangul, CJK punctuation, full-width
 *     forms) counts 2. Half-width katakana (U+FF61–U+FF9F) counts 1.
 *   - Emoji (default emoji presentation) count 2; ® © ™ count 1. Google
 *     does not document emoji counting (and its editorial policy disallows
 *     emoji), so 2 is the conservative choice and matches the previous
 *     UTF-16 count for most emoji.
 *   - Every other code point counts 1.
 */

// [start, end] inclusive, sorted. East Asian Wide (W) and Fullwidth (F) blocks.
const DOUBLE_WIDTH_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f], // Hangul Jamo (leading consonants)
  [0x2e80, 0x303e], // CJK radicals, Kangxi radicals, CJK symbols and punctuation, ideographic space
  [0x3041, 0x33ff], // Hiragana, Katakana, Bopomofo, Hangul compatibility Jamo, Kanbun, CJK strokes, enclosed CJK, CJK compatibility
  [0x3400, 0x4dbf], // CJK Extension A
  [0x4e00, 0x9fff], // CJK Unified Ideographs
  [0xa000, 0xa4cf], // Yi
  [0xa960, 0xa97f], // Hangul Jamo Extended-A
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xfe30, 0xfe4f], // CJK compatibility forms
  [0xff00, 0xff60], // Full-width ASCII forms
  [0xffe0, 0xffe6], // Full-width signs
  [0x1b000, 0x1b16f], // Kana supplement and extensions
  [0x20000, 0x2fffd], // CJK Extensions B–F, compatibility supplement
  [0x30000, 0x3fffd], // CJK Extensions G–H
];

// Emoji_Presentation, not Extended_Pictographic: the latter includes ® © ™,
// which are common in ad copy and render as ordinary single-width text.
const EMOJI = /\p{Emoji_Presentation}/u;

function isDoubleWidth(codePoint: number): boolean {
  for (const [start, end] of DOUBLE_WIDTH_RANGES) {
    if (codePoint < start) return false;
    if (codePoint <= end) return true;
  }
  return false;
}

export function googleAdsTextLength(text: string): number {
  let length = 0;
  for (const char of text.normalize("NFC")) {
    const codePoint = char.codePointAt(0)!;
    length += isDoubleWidth(codePoint) || EMOJI.test(char) ? 2 : 1;
  }
  return length;
}
