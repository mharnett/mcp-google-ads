/**
 * Positive-keyword guardrail at the call site: google_ads_create_keywords
 * driven through the real CallTool dispatch in src/index.ts with writes
 * enabled. A keyword that a negative already in place (account-level list,
 * list attached to the campaign, campaign negative, ad-group negative) would
 * block comes back in keyword_guard; the keyword is always written.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts and fetch is stubbed to throw, so
 * nothing here reaches Google Ads, the network, the credentials file or the
 * Keychain. All ids and names are fake.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { recorder, FAKE_CUSTOMER_ID } from "../tests/helpers/recordingGoogleAds.js";
import { server } from "./index.js";

vi.mock("google-ads-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("google-ads-api")>()),
  GoogleAdsApi: (await import("../tests/helpers/recordingGoogleAds.js")).FakeGoogleAdsApi,
}));
vi.mock("./credentials.js", async (importOriginal) =>
  (await import("../tests/helpers/recordingGoogleAds.js")).fakeCredentialsModule(
    await importOriginal<typeof import("./credentials.js")>(),
  ),
);

const CID = FAKE_CUSTOMER_ID;
// KeywordMatchType as the API returns it in query rows: EXACT=2, PHRASE=3, BROAD=4.
const EXACT = 2;
const PHRASE = 3;
const BROAD = 4;

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "positive-keyword-guard-call-site-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  recorder.reset();
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
  // The ad group the keywords go into belongs to campaign 31.
  recorder.answerQuery(/FROM ad_group\s+WHERE ad_group\.id = 41\b/, [{ campaign: { id: 31 } }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function createKeywords(keywords: Array<{ text: string; match_type: string }>): Promise<any> {
  const result: any = await client.callTool({
    name: "google_ads_create_keywords",
    arguments: { customer_id: CID, ad_group_id: "41", keywords },
  });
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

const ADGROUP_NEGATIVES = /FROM ad_group_criterion\b[\s\S]*negative = TRUE/;
const CAMPAIGN_NEGATIVES = /FROM campaign_criterion\b/;
const ACCOUNT_LISTS = /FROM customer_negative_criterion\b/;
const LIST_KEYWORDS = /FROM shared_criterion\b/;
const CAMPAIGN_LISTS = /FROM campaign_shared_set\b[\s\S]*campaign\.id = /;

const listKeywordRow = (setId: number, name: string, text: string, matchType: number) => ({
  shared_set: { id: setId, name },
  shared_criterion: { keyword: { text, match_type: matchType } },
});

describe("google_ads_create_keywords against negatives already in place", () => {
  it("warns when an account-level list blocks a keyword, and still writes it", async () => {
    recorder.answerQuery(ACCOUNT_LISTS, [
      { customer_negative_criterion: { negative_keyword_list: { shared_set: `customers/${CID}/sharedSets/71` } } },
    ]);
    recorder.answerQuery(LIST_KEYWORDS, [listKeywordRow(71, "Example exclusions", "free", BROAD)]);
    const body = await createKeywords([
      { text: "free scanner", match_type: "PHRASE" },
      { text: "data scanner", match_type: "EXACT" },
    ]);

    expect(body.success).toBe(true);
    const creates = recorder.callsTo("adGroupCriteria.create");
    expect(creates).toHaveLength(1);
    expect(creates[0].args[0]).toHaveLength(2);
    expect(body.keyword_guard.blocked_keywords).toBe(1);
    expect(body.keyword_guard.conflicts).toEqual([
      'keyword "free scanner" [PHRASE] would be blocked by existing negative "free" [BROAD] in account-level negative list Example exclusions (id 71): ' +
        "it will not serve until that negative is removed or narrowed",
    ]);
    expect(body.message).toMatch(/1 keyword\(s\) would be blocked by negatives already in place/);
    // The raw mutate result keeps its place.
    expect(body.result.results).toHaveLength(2);
  });

  it("reads the ad group's campaign negatives, campaign-attached lists and ad-group negatives", async () => {
    recorder.answerQuery(CAMPAIGN_NEGATIVES, [
      { campaign: { id: 31, name: "Example campaign 31" }, campaign_criterion: { keyword: { text: "jobs", match_type: PHRASE } } },
    ]);
    recorder.answerQuery(CAMPAIGN_LISTS, [{ shared_set: { id: 92 }, campaign: { id: 31 } }]);
    recorder.answerQuery(LIST_KEYWORDS, [listKeywordRow(92, "Example list", "careers", EXACT)]);
    recorder.answerQuery(ADGROUP_NEGATIVES, [
      { campaign: { id: 31 }, ad_group: { id: 41, name: "Example ad group 41" }, ad_group_criterion: { keyword: { text: "cheap", match_type: BROAD } } },
    ]);
    const body = await createKeywords([
      { text: "scanner jobs", match_type: "PHRASE" },
      { text: "careers", match_type: "BROAD" },
      { text: "cheap scanner", match_type: "EXACT" },
      { text: "scanner", match_type: "EXACT" },
    ]);

    expect(body.success).toBe(true);
    expect(recorder.callsTo("adGroupCriteria.create")).toHaveLength(1);
    expect(body.keyword_guard.blocked_keywords).toBe(3);
    expect(body.keyword_guard.conflicts[0]).toContain("campaign Example campaign 31 (id 31)");
    expect(body.keyword_guard.conflicts[1]).toContain("shared negative list Example list (id 92)");
    expect(body.keyword_guard.conflicts[2]).toContain("ad group Example ad group 41 (id 41)");
    expect(recorder.queries().find((g) => CAMPAIGN_NEGATIVES.test(g))).toMatch(/campaign\.id = 31\b/);
    expect(recorder.queries().find((g) => CAMPAIGN_LISTS.test(g))).toMatch(/campaign\.id = 31\b/);
    expect(recorder.queries().find((g) => ADGROUP_NEGATIVES.test(g))).toMatch(/ad_group\.id = 41\b/);
    // All the reads run before the write.
    const firstWrite = recorder.calls.findIndex((c) => c.method !== "query");
    const lastGuardRead = recorder.calls.map((c) => String(c.args[0])).findLastIndex((g) => ADGROUP_NEGATIVES.test(g));
    expect(lastGuardRead).toBeGreaterThanOrEqual(0);
    expect(lastGuardRead).toBeLessThan(firstWrite);
  });

  it("applies no close variants: a plural is not blocked by an EXACT negative", async () => {
    recorder.answerQuery(CAMPAIGN_NEGATIVES, [
      { campaign: { id: 31, name: "Example campaign 31" }, campaign_criterion: { keyword: { text: "scanner", match_type: EXACT } } },
    ]);
    const body = await createKeywords([{ text: "scanners", match_type: "EXACT" }]);

    expect(body.success).toBe(true);
    expect(body.keyword_guard.existing_negatives_checked).toBe(1);
    expect(body.keyword_guard.conflicts).toEqual([]);
    expect(body.message).not.toMatch(/blocked/);
  });

  it("a failed read of existing negatives warns and never blocks the write", async () => {
    recorder.answerQuery(CAMPAIGN_NEGATIVES, () => {
      throw new Error("simulated read failure");
    });
    const body = await createKeywords([{ text: "free scanner", match_type: "PHRASE" }]);

    expect(body.success).toBe(true);
    expect(recorder.callsTo("adGroupCriteria.create")).toHaveLength(1);
    expect(body.keyword_guard.warnings.some((w: string) => /could not read the negatives already in place/.test(w))).toBe(true);
  });

  it("refuses a non-numeric ad group id before any GAQL or write", async () => {
    const result: any = await client.callTool({
      name: "google_ads_create_keywords",
      arguments: { customer_id: CID, ad_group_id: "41 OR 1=1", keywords: [{ text: "free scanner", match_type: "PHRASE" }] },
    });
    expect(String(result.content?.[0]?.text ?? "")).toMatch(/ad_group_id must be a numeric id/);
    expect(recorder.queries().some((g) => g.includes("1=1"))).toBe(false);
    expect(recorder.callsTo("adGroupCriteria.create")).toEqual([]);
  });
});
