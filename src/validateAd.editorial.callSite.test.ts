/**
 * google_ads_validate_ad returns editorial-policy warnings beside its errors.
 *
 * Google's editorial rules (capitalization, punctuation, spacing, phone
 * numbers, repetition, display URL) pass at creation and fail in review a day
 * or two later. The tool reports them as `warnings`: they never flip `valid`,
 * and the copy in them is exactly what the caller sent.
 *
 * Drives the real CallTool dispatch in src/index.ts. Containment: GoogleAdsApi
 * and the credential chain are the recording fakes in
 * tests/helpers/recordingGoogleAds.ts and fetch is stubbed to throw; the test
 * also asserts no Google Ads call was made.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { recorder } from "../tests/helpers/recordingGoogleAds.js";
import { server } from "./index.js";
import { tools } from "./tools.js";

vi.mock("google-ads-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("google-ads-api")>()),
  GoogleAdsApi: (await import("../tests/helpers/recordingGoogleAds.js")).FakeGoogleAdsApi,
}));
vi.mock("./credentials.js", async (importOriginal) =>
  (await import("../tests/helpers/recordingGoogleAds.js")).fakeCredentialsModule(
    await importOriginal<typeof import("./credentials.js")>(),
  ),
);

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "validate-ad-editorial-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => recorder.reset());

const HEADLINES = [
  "Buy FLOWERS!! 🌹",
  "Same Day Delivery",
  "ZTNA for Remote Teams",
  "Fresh Roses From Local Farms",
  "Hand-Tied Bouquets",
  "Birthday Flowers",
  "Anniversary Roses",
  "Sympathy Arrangements",
  "Local Florists Near You",
  "Seasonal Tulips",
  "Order by 2pm",
  "Free Gift Message",
  "Orchids and Succulents",
  "Weekly Flower Plans",
  "Corporate Gifting",
];
const DESCRIPTIONS = [
  "Order fresh flowers today and get them delivered the same day.",
  "Hand-tied bouquets for birthdays, anniversaries and every occasion.",
  "Call 1-800-123-4567 to order.",
  "Seasonal stems picked each morning by local growers.",
];

async function validate(extra: Record<string, unknown> = {}): Promise<any> {
  const result: any = await client.callTool({
    name: "google_ads_validate_ad",
    arguments: {
      headlines: HEADLINES,
      descriptions: DESCRIPTIONS,
      final_urls: ["https://www.example.com/flowers"],
      path1: "flowers",
      path2: "roses",
      labels: ["claude-12-08-26"],
      ...extra,
    },
  });
  expect(result.isError, result.content[0].text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

describe("google_ads_validate_ad editorial warnings", () => {
  it("returns { valid, errors, warnings } with one shape per warning, and valid stays true", async () => {
    const out = await validate();
    expect(Object.keys(out).sort()).toEqual(["errors", "valid", "warnings"]);
    expect(out.valid).toBe(true);
    expect(out.errors).toEqual([]);
    expect(Array.isArray(out.warnings)).toBe(true);
    for (const w of out.warnings) {
      expect(Object.keys(w).sort()).toEqual(["check", "field", "message", "policy_url", "rule", "text"]);
      for (const key of Object.keys(w)) expect(typeof w[key], key).toBe("string");
    }
    const checks = out.warnings.map((w: any) => `${w.field} ${w.rule}/${w.check}`);
    expect(checks).toEqual(
      expect.arrayContaining([
        "headlines[0] punctuation_and_symbols/emoji",
        "headlines[0] punctuation_and_symbols/repeated_punctuation",
        "headlines[0] capitalization/all_caps",
        "headlines[2] capitalization/all_caps",
        "descriptions[2] phone_number_in_ad_text/phone_number",
      ]),
    );
  });

  it("reports the copy exactly as sent: no truncation, no rewrite", async () => {
    const out = await validate();
    for (const w of out.warnings) {
      const [, list, index] = w.field.match(/^(headlines|descriptions)\[(\d+)\]$/) ?? [];
      if (!list) continue;
      const sent = list === "headlines" ? HEADLINES : DESCRIPTIONS;
      expect(w.text).toBe(sent[Number(index)]);
    }
  });

  it("extends the acronym allowlist with the acronyms argument", async () => {
    const out = await validate({ acronyms: ["ZTNA"] });
    const fields = out.warnings.filter((w: any) => w.check === "all_caps").map((w: any) => w.field);
    expect(fields).toEqual(["headlines[0]"]);
  });

  it("keeps errors and warnings apart: a length error still sets valid false", async () => {
    const out = await validate({ headlines: ["This headline is far too long to fit in thirty", ...HEADLINES.slice(1)] });
    expect(out.valid).toBe(false);
    expect(out.errors.join("\n")).toMatch(/Headline 1 too long/);
  });

  it("makes no Google Ads call", async () => {
    await validate();
    expect(recorder.calls).toEqual([]);
  });

  it("declares the optional acronyms argument in the tool schema", () => {
    const schema = tools.find((t) => t.name === "google_ads_validate_ad")!.inputSchema as any;
    expect(schema.properties.acronyms).toMatchObject({ type: "array", items: { type: "string" } });
    expect(schema.required).not.toContain("acronyms");
  });
});
