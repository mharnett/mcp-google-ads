/**
 * Negative-keyword guardrails against negatives already in place, at the call site:
 * google_ads_add_campaign_negatives, google_ads_add_adgroup_negatives and
 * google_ads_add_shared_negatives driven through the real CallTool dispatch in
 * src/index.ts with writes enabled.
 *
 *   * a shared list attached at the account level is checked against every
 *     keyword in the account, and its blast radius says so;
 *   * an add an existing negative (account-level list, campaign-attached list,
 *     campaign or ad-group negative) already covers is a warning;
 *   * an existing negative that already blocks a live keyword is a warning;
 *   * a failed read of existing negatives never blocks the write.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts, fetch is stubbed to throw, the
 * override webhook/Slack env vars are blanked and the override log goes to a
 * temp file, so nothing here reaches Google Ads, the network, the credentials
 * file or the Keychain. All ids and names are fake.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
// Enum values as the API returns them in query rows (calibrated read-only):
// AdGroupCriterionStatus / CampaignStatus ENABLED=2, PAUSED=3; KeywordMatchType EXACT=2, PHRASE=3, BROAD=4.
const ENABLED = 2;
const PAUSED = 3;
const EXACT = 2;
const PHRASE = 3;
const BROAD = 4;

let client: Client;
let logPath: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "negative-guard-existing-call-site-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  recorder.reset();
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
  vi.stubEnv("GOOGLE_ADS_MCP_OVERRIDE_WEBHOOK_URL", "");
  vi.stubEnv("GOOGLE_ADS_MCP_OVERRIDE_SLACK_TOKEN", "");
  vi.stubEnv("GOOGLE_ADS_MCP_OVERRIDE_SLACK_CHANNEL", "");
  logPath = join(mkdtempSync(join(tmpdir(), "neg-guard-existing-")), "overrides.jsonl");
  vi.stubEnv("GOOGLE_ADS_MCP_OVERRIDE_LOG", logPath);
});

afterEach(() => {
  vi.unstubAllEnvs();
});


async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const result: any = await client.callTool({ name, arguments: { customer_id: CID, ...args } });
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

function positiveRow(text: string, opts: { campaignId?: number; adGroupId?: number; criterionId?: number } = {}) {
  const campaignId = opts.campaignId ?? 31;
  const adGroupId = opts.adGroupId ?? 41;
  return {
    campaign: { id: campaignId, name: `Example campaign ${campaignId}` },
    ad_group: { id: adGroupId, name: `Example ad group ${adGroupId}` },
    ad_group_criterion: { criterion_id: opts.criterionId ?? 9001, status: ENABLED, keyword: { text, match_type: PHRASE } },
  };
}

const POSITIVES = /FROM ad_group_criterion\b[\s\S]*negative = FALSE/;
const ADGROUP_NEGATIVES = /FROM ad_group_criterion\b[\s\S]*negative = TRUE/;
const CAMPAIGN_NEGATIVES = /FROM campaign_criterion\b/;
const ACCOUNT_LISTS = /FROM customer_negative_criterion\b/;
const LIST_KEYWORDS = /FROM shared_criterion\b/;
const ATTACHED = /FROM campaign_shared_set\b[\s\S]*shared_set\.id = /;
const CAMPAIGN_LISTS = /FROM campaign_shared_set\b[\s\S]*campaign\.id = /;

const accountListRow = (setId: number) => ({
  customer_negative_criterion: { negative_keyword_list: { shared_set: `customers/${CID}/sharedSets/${setId}` } },
});
const listKeywordRow = (setId: number, name: string, text: string, matchType: number) => ({
  shared_set: { id: setId, name },
  shared_criterion: { keyword: { text, match_type: matchType } },
});

describe("google_ads_add_shared_negatives on a list attached at the account level", () => {
  it("checks every keyword in the account and refuses a conflict, with an account-level blast radius", async () => {
    recorder.answerQuery(ACCOUNT_LISTS, [accountListRow(71)]);
    recorder.answerQuery(POSITIVES, [positiveRow("free scanner", { campaignId: 35 })]);
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "71",
      keywords: [{ text: "free", match_type: "BROAD" }],
    });

    expect(body.success).toBe(false);
    expect(body.write_made).toBe(false);
    expect(body.error).toContain("Example campaign 35 (id 35)");
    expect(recorder.callsTo("sharedCriteria.create")).toEqual([]);
    const q = recorder.queries().find((g) => POSITIVES.test(g))!;
    expect(q).not.toMatch(/campaign\.id (=|IN)/);
    const a = recorder.queries().find((g) => ACCOUNT_LISTS.test(g))!;
    expect(a).toMatch(/customer_negative_criterion\.type = 'NEGATIVE_KEYWORD_LIST'/);
  });

  it("is not reported as attached to nothing, and warns when the list already holds the keyword", async () => {
    recorder.answerQuery(ACCOUNT_LISTS, [accountListRow(71)]);
    recorder.answerQuery(LIST_KEYWORDS, [listKeywordRow(71, "Example exclusions", "free trial", PHRASE)]);
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "71",
      keywords: [{ text: "free trial", match_type: "EXACT" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("sharedCriteria.create")).toHaveLength(1);
    expect(body.blast_radius.account_level).toBe(true);
    expect(body.blast_radius.summary).toMatch(/account level/);
    expect(body.negative_guard.already_covered).toHaveLength(1);
    expect(body.negative_guard.already_covered[0]).toContain("Example exclusions (id 71)");
    const l = recorder.queries().find((g) => LIST_KEYWORDS.test(g))!;
    expect(l).toMatch(/shared_set\.id IN \(71\)/);
    expect(l).toMatch(/shared_criterion\.type = 'KEYWORD'/);
  });

  it("a list attached only to campaigns still reads only those campaigns' keywords", async () => {
    recorder.answerQuery(ACCOUNT_LISTS, [accountListRow(71)]);
    recorder.answerQuery(ATTACHED, [{ campaign: { id: 31, name: "Example campaign 31", status: ENABLED } }]);
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "91",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(body.blast_radius.account_level).toBe(false);
    expect(recorder.queries().find((g) => POSITIVES.test(g))).toMatch(/campaign\.id IN \(31\)/);
    expect(recorder.queries().find((g) => LIST_KEYWORDS.test(g))).toMatch(/shared_set\.id IN \(91, 71\)/);
  });
});

describe("google_ads_add_campaign_negatives against negatives already in place", () => {
  it("warns when an account-level list already covers the add, and writes it", async () => {
    recorder.answerQuery(ACCOUNT_LISTS, [accountListRow(71)]);
    recorder.answerQuery(LIST_KEYWORDS, [listKeywordRow(71, "Example exclusions", "free", BROAD)]);
    recorder.answerQuery(POSITIVES, [positiveRow("data scanner")]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("campaignCriteria.create")).toHaveLength(1);
    expect(body.negative_guard.already_covered).toEqual([
      'negative "free trial" [PHRASE] is already covered by existing negative "free" [BROAD] in account-level negative list Example exclusions (id 71): adding it changes nothing',
    ]);
    expect(body.negative_guard.existing_negatives_checked).toBe(1);
  });

  it("reads the campaign's own negatives and attached lists, scoped to that campaign", async () => {
    recorder.answerQuery(CAMPAIGN_NEGATIVES, [
      { campaign: { id: 31, name: "Example campaign 31" }, campaign_criterion: { keyword: { text: "jobs", match_type: EXACT } } },
    ]);
    recorder.answerQuery(CAMPAIGN_LISTS, [{ shared_set: { id: 92 }, campaign: { id: 31 } }]);
    recorder.answerQuery(LIST_KEYWORDS, [listKeywordRow(92, "Example list", "careers", PHRASE)]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [
        { text: "jobs", match_type: "EXACT" },
        { text: "careers page", match_type: "PHRASE" },
      ],
    });

    expect(body.success).toBe(true);
    expect(body.negative_guard.already_covered).toHaveLength(2);
    expect(body.negative_guard.already_covered[0]).toContain("campaign Example campaign 31 (id 31)");
    expect(body.negative_guard.already_covered[1]).toContain("shared negative list Example list (id 92)");
    const c = recorder.queries().find((g) => CAMPAIGN_NEGATIVES.test(g))!;
    expect(c).toMatch(/campaign\.id = 31\b/);
    expect(c).toMatch(/campaign_criterion\.negative = TRUE/);
    expect(c).toMatch(/campaign_criterion\.type = 'KEYWORD'/);
    const s = recorder.queries().find((g) => CAMPAIGN_LISTS.test(g))!;
    expect(s).toMatch(/campaign_shared_set\.status = 'ENABLED'/);
    expect(s).toMatch(/shared_set\.type = 'NEGATIVE_KEYWORDS'/);
    const g = recorder.queries().find((q) => ADGROUP_NEGATIVES.test(q))!;
    expect(g).toMatch(/campaign\.id = 31\b/);
  });

  it("warns that an existing ad-group negative already blocks a live keyword in its ad group only", async () => {
    recorder.answerQuery(POSITIVES, [
      positiveRow("free scanner", { adGroupId: 41, criterionId: 1 }),
      positiveRow("free scanner", { adGroupId: 42, criterionId: 2 }),
    ]);
    recorder.answerQuery(ADGROUP_NEGATIVES, [
      { campaign: { id: 31 }, ad_group: { id: 42, name: "Example ad group 42" }, ad_group_criterion: { keyword: { text: "free", match_type: BROAD } } },
    ]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "jobs", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(body.negative_guard.existing_conflicts_total).toBe(1);
    expect(body.negative_guard.existing_conflicts[0]).toContain("ad group Example ad group 42 (id 42)");
    expect(body.negative_guard.existing_conflicts[0]).toContain("(id 2)");
    // A new negative that only overlaps an ad-group negative is not "covered" for the whole campaign.
    expect(body.negative_guard.already_covered).toEqual([]);
  });

  it("a failed read of existing negatives warns and never blocks the write", async () => {
    recorder.answerQuery(CAMPAIGN_NEGATIVES, () => {
      throw new Error("simulated read failure");
    });
    recorder.answerQuery(POSITIVES, [positiveRow("data scanner")]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("campaignCriteria.create")).toHaveLength(1);
    expect(body.negative_guard.warnings.some((w: string) => /could not read the negatives already in place/.test(w))).toBe(true);
  });
});

describe("google_ads_add_adgroup_negatives against negatives already in place", () => {
  it("warns on a duplicate of the ad group's own negative and reads its campaign's negatives", async () => {
    recorder.answerQuery(POSITIVES, [positiveRow("data scanner", { campaignId: 33, adGroupId: 43 })]);
    recorder.answerQuery(ADGROUP_NEGATIVES, [
      { campaign: { id: 33 }, ad_group: { id: 43, name: "Example ad group 43" }, ad_group_criterion: { keyword: { text: "free trial", match_type: PHRASE } } },
    ]);
    const body = await call("google_ads_add_adgroup_negatives", {
      ad_group_id: "43",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("adGroupCriteria.create")).toHaveLength(1);
    expect(body.negative_guard.already_covered[0]).toContain("ad group Example ad group 43 (id 43)");
    expect(recorder.queries().find((g) => ADGROUP_NEGATIVES.test(g))).toMatch(/ad_group\.id = 43\b/);
    expect(recorder.queries().find((g) => CAMPAIGN_NEGATIVES.test(g))).toMatch(/campaign\.id = 33\b/);
  });

  it("looks the campaign up when the ad group has no keywords", async () => {
    recorder.answerQuery(/FROM ad_group\s+WHERE ad_group\.id = 44\b/, [{ ad_group: { id: 44, name: "Example ad group 44" }, campaign: { id: 34 } }]);
    recorder.answerQuery(CAMPAIGN_NEGATIVES, [
      { campaign: { id: 34, name: "Example campaign 34" }, campaign_criterion: { keyword: { text: "free", match_type: BROAD } } },
    ]);
    const body = await call("google_ads_add_adgroup_negatives", {
      ad_group_id: "44",
      keywords: [{ text: "free download", match_type: "BROAD" }],
    });

    expect(body.success).toBe(true);
    expect(body.negative_guard.already_covered[0]).toContain("campaign Example campaign 34 (id 34)");
    expect(recorder.queries().find((g) => CAMPAIGN_NEGATIVES.test(g))).toMatch(/campaign\.id = 34\b/);
  });
});
