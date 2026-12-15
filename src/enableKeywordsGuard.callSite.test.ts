/**
 * Positive-keyword guardrail on google_ads_enable_keywords, driven through the
 * real CallTool dispatch in src/index.ts with writes enabled. Enabling is when
 * a PAUSED keyword starts serving, so a keyword that a negative already in
 * place (account-level list, list attached to its campaign, campaign negative,
 * ad-group negative) would block comes back in keyword_guard. Warn-only: the
 * enable always goes through.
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

const rn = (adGroupId: number, criterionId: number) => `customers/${CID}/adGroupCriteria/${adGroupId}~${criterionId}`;

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "enable-keywords-guard-call-site-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  recorder.reset();
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function enableKeywords(names: string[]): Promise<any> {
  const result: any = await client.callTool({
    name: "google_ads_enable_keywords",
    arguments: { customer_id: CID, criterion_resource_names: names },
  });
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

const ENABLED_KEYWORDS = /FROM ad_group_criterion\b[\s\S]*ad_group_criterion\.resource_name IN/;
const ADGROUP_NEGATIVES = /FROM ad_group_criterion\b[\s\S]*negative = TRUE/;
const CAMPAIGN_NEGATIVES = /FROM campaign_criterion\b/;
const ACCOUNT_LISTS = /FROM customer_negative_criterion\b/;
const LIST_KEYWORDS = /FROM shared_criterion\b/;
const CAMPAIGN_LISTS = /FROM campaign_shared_set\b[\s\S]*campaign\.id = /;

const keywordRow = (adGroupId: number, adGroupName: string, campaignId: number, criterionId: number, text: string, matchType: number) => ({
  campaign: { id: campaignId },
  ad_group: { id: adGroupId, name: adGroupName },
  ad_group_criterion: { resource_name: rn(adGroupId, criterionId), keyword: { text, match_type: matchType } },
});

/** The update the enable sends: every resource name, status ENABLED. */
function enableUpdate(): Array<{ resource_name: string; status: unknown }> {
  const updates = recorder.callsTo("adGroupCriteria.update");
  expect(updates).toHaveLength(1);
  return updates[0].args[0];
}

describe("google_ads_enable_keywords against negatives already in place", () => {
  it("warns when an account-level list blocks a keyword being enabled, and still enables it", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, [
      keywordRow(41, "Example ad group 41", 31, 901, "free scanner", PHRASE),
      keywordRow(41, "Example ad group 41", 31, 902, "data scanner", EXACT),
    ]);
    recorder.answerQuery(ACCOUNT_LISTS, [
      { customer_negative_criterion: { negative_keyword_list: { shared_set: `customers/${CID}/sharedSets/71` } } },
    ]);
    recorder.answerQuery(LIST_KEYWORDS, [
      { shared_set: { id: 71, name: "Example exclusions" }, shared_criterion: { keyword: { text: "free", match_type: BROAD } } },
    ]);
    const body = await enableKeywords([rn(41, 901), rn(41, 902)]);

    expect(body.success).toBe(true);
    expect(enableUpdate().map((o) => o.resource_name)).toEqual([rn(41, 901), rn(41, 902)]);
    expect(body.keyword_guard.checked_keywords).toBe(2);
    expect(body.keyword_guard.blocked_keywords).toBe(1);
    expect(body.keyword_guard.conflicts).toEqual([
      'keyword "free scanner" [PHRASE] in ad group Example ad group 41 (id 41) would be blocked by existing negative "free" [BROAD] in account-level negative list Example exclusions (id 71): ' +
        "it will not serve until that negative is removed or narrowed",
    ]);
    expect(body.message).toMatch(/^Keywords enabled and now LIVE\. 1 enabled keyword\(s\) are blocked by negatives already in place/);
    // The raw mutate result keeps its place.
    expect(body.results.results).toHaveLength(2);
  });

  it("checks each keyword against its own campaign's negatives and ad-group negatives, before the write", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, [
      keywordRow(41, "Example ad group 41", 31, 901, "scanner jobs", PHRASE),
      keywordRow(42, "Example ad group 42", 31, 902, "cheap scanner", EXACT),
      keywordRow(51, "Example ad group 51", 32, 903, "scanner jobs", PHRASE),
    ]);
    // Campaign 31 has "jobs" as a negative; campaign 32 does not.
    recorder.answerQuery(CAMPAIGN_NEGATIVES, (gaql) =>
      /campaign\.id = 31\b/.test(gaql)
        ? [{ campaign: { id: 31, name: "Example campaign 31" }, campaign_criterion: { keyword: { text: "jobs", match_type: PHRASE } } }]
        : [],
    );
    // Ad group 42 (campaign 31) has "cheap" as its own negative.
    recorder.answerQuery(ADGROUP_NEGATIVES, (gaql) =>
      /campaign\.id = 31\b/.test(gaql)
        ? [{ campaign: { id: 31 }, ad_group: { id: 42, name: "Example ad group 42" }, ad_group_criterion: { keyword: { text: "cheap", match_type: BROAD } } }]
        : [],
    );
    const body = await enableKeywords([rn(41, 901), rn(42, 902), rn(51, 903)]);

    expect(body.success).toBe(true);
    expect(enableUpdate()).toHaveLength(3);
    expect(body.keyword_guard.blocked_keywords).toBe(2);
    expect(body.keyword_guard.conflicts).toHaveLength(2);
    expect(body.keyword_guard.conflicts[0]).toContain('"scanner jobs" [PHRASE] in ad group Example ad group 41 (id 41)');
    expect(body.keyword_guard.conflicts[0]).toContain("campaign Example campaign 31 (id 31)");
    expect(body.keyword_guard.conflicts[1]).toContain('"cheap scanner" [EXACT] in ad group Example ad group 42 (id 42)');
    expect(body.keyword_guard.conflicts[1]).toContain("ad group Example ad group 42 (id 42):");
    expect(body.keyword_guard.conflicts.join("\n")).not.toContain("Example ad group 51");

    // One read for the keywords, naming every resource name; negatives read per campaign.
    const keywordReads = recorder.queries().filter((g) => ENABLED_KEYWORDS.test(g));
    expect(keywordReads).toHaveLength(1);
    for (const name of [rn(41, 901), rn(42, 902), rn(51, 903)]) expect(keywordReads[0]).toContain(`'${name}'`);
    const campaignReads = recorder.queries().filter((g) => CAMPAIGN_NEGATIVES.test(g));
    expect(campaignReads.some((g) => /campaign\.id = 31\b/.test(g))).toBe(true);
    expect(campaignReads.some((g) => /campaign\.id = 32\b/.test(g))).toBe(true);
    expect(recorder.queries().filter((g) => CAMPAIGN_LISTS.test(g))).toHaveLength(2);

    // Every guard read runs before the enable.
    const firstWrite = recorder.calls.findIndex((c) => c.method !== "query");
    const lastGuardRead = recorder.calls
      .map((c) => String(c.args[0]))
      .findLastIndex((g) => ADGROUP_NEGATIVES.test(g) || ENABLED_KEYWORDS.test(g) || CAMPAIGN_NEGATIVES.test(g));
    expect(firstWrite).toBeGreaterThanOrEqual(0);
    expect(lastGuardRead).toBeLessThan(firstWrite);
  });

  it("is clean when nothing blocks the keywords", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, [keywordRow(41, "Example ad group 41", 31, 901, "scanners", EXACT)]);
    recorder.answerQuery(CAMPAIGN_NEGATIVES, [
      { campaign: { id: 31, name: "Example campaign 31" }, campaign_criterion: { keyword: { text: "scanner", match_type: EXACT } } },
    ]);
    const body = await enableKeywords([rn(41, 901)]);

    expect(body.success).toBe(true);
    expect(body.message).toBe("Keywords enabled and now LIVE");
    expect(body.keyword_guard.existing_negatives_checked).toBe(1);
    expect(body.keyword_guard.conflicts).toEqual([]);
    expect(body.keyword_guard.warnings).toEqual([]);
  });

  it("a failed read of the keywords warns and never blocks the enable", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, () => {
      throw new Error("simulated read failure");
    });
    const body = await enableKeywords([rn(41, 901)]);

    expect(body.success).toBe(true);
    expect(enableUpdate()).toHaveLength(1);
    expect(body.keyword_guard.warnings.some((w: string) => /could not read the keywords being enabled/.test(w))).toBe(true);
  });

  it("a failed read of the negatives warns and never blocks the enable", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, [keywordRow(41, "Example ad group 41", 31, 901, "free scanner", PHRASE)]);
    recorder.answerQuery(CAMPAIGN_NEGATIVES, () => {
      throw new Error("simulated read failure");
    });
    const body = await enableKeywords([rn(41, 901)]);

    expect(body.success).toBe(true);
    expect(enableUpdate()).toHaveLength(1);
    expect(body.keyword_guard.warnings.some((w: string) => /could not read the negatives already in place/.test(w))).toBe(true);
  });

  it("warns about keywords it could not check, and keeps a malformed resource name out of GAQL", async () => {
    recorder.answerQuery(ENABLED_KEYWORDS, [keywordRow(41, "Example ad group 41", 31, 901, "data scanner", EXACT)]);
    const bad = `${rn(41, 902)}' OR 1=1 --`;
    const body = await enableKeywords([rn(41, 901), rn(41, 903), bad]);

    expect(body.success).toBe(true);
    // Warn-only: the enable is sent exactly as asked.
    expect(enableUpdate().map((o) => o.resource_name)).toEqual([rn(41, 901), rn(41, 903), bad]);
    expect(recorder.queries().some((g) => g.includes("1=1"))).toBe(false);
    expect(body.keyword_guard.checked_keywords).toBe(1);
    expect(body.keyword_guard.warnings).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/1 resource name\(s\) are not keyword criterion resource names/),
        expect.stringMatching(/1 keyword\(s\) were not found as positive keywords/),
      ]),
    );
  });
});
