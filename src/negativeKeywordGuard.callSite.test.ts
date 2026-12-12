/**
 * Negative-keyword guardrails at the call site: google_ads_add_campaign_negatives,
 * google_ads_add_adgroup_negatives and google_ads_add_shared_negatives driven
 * through the real CallTool dispatch in src/index.ts with writes enabled.
 *
 *   * a negative that blocks an ENABLED/PAUSED positive in scope is refused and
 *     the create is NEVER called;
 *   * confirm_override + reason writes it and logs the override;
 *   * a one-word BROAD negative is a warning, not a refusal;
 *   * a shared list reports the campaigns it is attached to.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts, fetch is stubbed to throw, the
 * override webhook/Slack env vars are blanked and the override log goes to a
 * temp file, so nothing here reaches Google Ads, the network, the credentials
 * file or the Keychain. All ids and names are fake.
 */

import { mkdtempSync, readFileSync } from "node:fs";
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
const PHRASE = 3;

let client: Client;
let logPath: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "negative-guard-call-site-test", version: "0.0.0" }, { capabilities: {} });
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
  logPath = join(mkdtempSync(join(tmpdir(), "neg-guard-")), "overrides.jsonl");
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

function positiveRow(text: string, opts: { campaignId?: number; status?: number; criterionId?: number } = {}) {
  const campaignId = opts.campaignId ?? 31;
  return {
    campaign: { id: campaignId, name: `Example campaign ${campaignId}` },
    ad_group: { id: 41, name: "Example ad group" },
    ad_group_criterion: {
      criterion_id: opts.criterionId ?? 9001,
      status: opts.status ?? ENABLED,
      keyword: { text, match_type: PHRASE },
    },
  };
}

// Positive keywords only: the ad-group negatives read is also FROM ad_group_criterion.
const KEYWORD_QUERY = /FROM ad_group_criterion\b[\s\S]*negative = FALSE/;
const ATTACHED_QUERY = /FROM campaign_shared_set\b/;

describe("google_ads_add_campaign_negatives", () => {
  it("refuses a negative that blocks an enabled keyword in the campaign and creates nothing", async () => {
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("free data scanner")]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "free", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(false);
    expect(body.write_made).toBe(false);
    expect(body.error).toContain('"free data scanner"');
    expect(body.error).toContain("Example ad group (id 41)");
    expect(body.write_guard_findings).toHaveLength(1);
    expect(recorder.callsTo("campaignCriteria.create")).toEqual([]);

    const q = recorder.queries().find((g) => KEYWORD_QUERY.test(g))!;
    expect(q).toMatch(/campaign\.id = 31\b/);
    expect(q).toMatch(/ad_group_criterion\.status IN \('ENABLED', 'PAUSED'\)/);
    expect(q).toMatch(/ad_group_criterion\.negative = FALSE/);
  });

  it("refuses when the blocked keyword is PAUSED", async () => {
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("free trial", { status: PAUSED })]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "free trial", match_type: "EXACT" }],
    });
    expect(body.success).toBe(false);
    expect(body.error).toContain("PAUSED keyword");
    expect(recorder.callsTo("campaignCriteria.create")).toEqual([]);
  });

  it("writes with confirm_override + reason, reports the override and logs it", async () => {
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("free data scanner")]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "free", match_type: "PHRASE" }],
      confirm_override: true,
      reason: "retiring the free keyword",
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("campaignCriteria.create")).toHaveLength(1);
    expect(body.negative_guard.override).toBe(true);
    expect(body.negative_guard.conflicts).toHaveLength(1);
    expect(body.override_log.logged).toBe(true);
    const line = JSON.parse(readFileSync(logPath, "utf8").trim());
    expect(line.tool).toBe("google_ads_add_campaign_negatives");
    expect(line.reason).toBe("retiring the free keyword");
    expect(line.kind).toBe("write_guard");
  });

  it("writes a non-conflicting one-word BROAD negative with a warning", async () => {
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("data scanner")]);
    const body = await call("google_ads_add_campaign_negatives", {
      campaign_id: "31",
      keywords: [{ text: "jobs", match_type: "BROAD" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("campaignCriteria.create")).toHaveLength(1);
    expect(body.negative_guard.override).toBe(false);
    expect(body.negative_guard.checked_keywords).toBe(1);
    expect(body.negative_guard.warnings).toHaveLength(1);
    expect(body.negative_guard.warnings[0]).toMatch(/one-word BROAD/);
    expect(body.override_log).toBeUndefined();
  });
});

describe("google_ads_add_adgroup_negatives", () => {
  it("checks only the ad group's keywords and refuses a conflict", async () => {
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("cloud backup")]);
    const body = await call("google_ads_add_adgroup_negatives", {
      ad_group_id: "41",
      keywords: [{ text: "backup cloud", match_type: "BROAD" }],
    });

    expect(body.success).toBe(false);
    expect(body.write_made).toBe(false);
    expect(recorder.callsTo("adGroupCriteria.create")).toEqual([]);
    const q = recorder.queries().find((g) => KEYWORD_QUERY.test(g))!;
    expect(q).toMatch(/ad_group\.id = 41\b/);
  });
});

describe("google_ads_add_shared_negatives", () => {
  const attached = [
    { campaign: { id: 31, name: "Example campaign 31", status: ENABLED } },
    { campaign: { id: 32, name: "Example campaign 32", status: PAUSED } },
  ];

  it("checks keywords in every attached campaign and refuses a conflict", async () => {
    recorder.answerQuery(ATTACHED_QUERY, attached);
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("free scanner", { campaignId: 32 })]);
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "91",
      keywords: [{ text: "free", match_type: "BROAD" }],
    });

    expect(body.success).toBe(false);
    expect(body.error).toContain("Example campaign 32 (id 32)");
    expect(recorder.callsTo("sharedCriteria.create")).toEqual([]);

    const a = recorder.queries().find((g) => ATTACHED_QUERY.test(g))!;
    expect(a).toMatch(/shared_set\.id = 91\b/);
    expect(a).toMatch(/campaign_shared_set\.status = 'ENABLED'/);
    const q = recorder.queries().find((g) => KEYWORD_QUERY.test(g))!;
    expect(q).toMatch(/campaign\.id IN \(31, 32\)/);
  });

  it("reports the blast radius on a clean write", async () => {
    recorder.answerQuery(ATTACHED_QUERY, attached);
    recorder.answerQuery(KEYWORD_QUERY, [positiveRow("data scanner")]);
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "91",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(recorder.callsTo("sharedCriteria.create")).toHaveLength(1);
    expect(body.blast_radius.campaigns_attached).toBe(2);
    expect(body.blast_radius.enabled_campaigns).toBe(1);
    expect(body.blast_radius.paused_campaigns).toBe(1);
    expect(body.blast_radius.campaigns[0]).toEqual({ name: "Example campaign 31", id: "31", status: "ENABLED" });
    expect(body.audit_label).toBeNull();
  });

  it("a list attached to nothing skips the keyword read and says so", async () => {
    const body = await call("google_ads_add_shared_negatives", {
      shared_set_id: "91",
      keywords: [{ text: "free trial", match_type: "PHRASE" }],
    });

    expect(body.success).toBe(true);
    expect(body.blast_radius.campaigns_attached).toBe(0);
    expect(body.blast_radius.summary).toMatch(/not attached/);
    expect(recorder.queries().some((g) => KEYWORD_QUERY.test(g))).toBe(false);
  });
});
