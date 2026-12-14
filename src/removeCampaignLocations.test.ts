/**
 * google_ads_remove_campaign_locations: remove targeted countries/regions from
 * a campaign, guarded.
 *
 * Before this tool the only way to drop a campaign location through the MCP was
 * google_ads_remove_campaign_negatives, which removes any campaign criterion by
 * resource name and so can silently strip a campaign's last location (zero
 * locations = serves worldwide; the 2026-06/07 Demand Gen incident spent 88% of
 * $42K outside its countries). This tool reads the campaign's live locations
 * first and refuses: an id that isn't a targeted location, a removal that leaves
 * no targeted location, and VIDEO campaigns (the API refuses their targeting
 * mutates). Dry-run unless confirm: true.
 *
 * Containment: recording fakes from tests/helpers/recordingGoogleAds.ts; fetch
 * throws, so nothing reaches Google Ads, the network or the Keychain.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { recorder, FAKE_CUSTOMER_ID } from "../tests/helpers/recordingGoogleAds.js";
import { server } from "./index.js";
import { tools } from "./tools.js";
import { WRITE_TOOLS } from "./writeGate.js";

vi.mock("google-ads-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("google-ads-api")>()),
  GoogleAdsApi: (await import("../tests/helpers/recordingGoogleAds.js")).FakeGoogleAdsApi,
}));
vi.mock("./credentials.js", async (importOriginal) =>
  (await import("../tests/helpers/recordingGoogleAds.js")).fakeCredentialsModule(
    await importOriginal<typeof import("./credentials.js")>(),
  ),
);

const TOOL = "google_ads_remove_campaign_locations";
const CID = FAKE_CUSTOMER_ID;
const FIXED_NOW = new Date("2026-12-14T20:00:00Z"); // 12:00 PST → claude-12-14-26
const AUDIT_LABEL = "claude-12-14-26";
const AUDIT_LABEL_RN = `customers/${CID}/labels/900`;
const SEARCH = 2;
const VIDEO = 6;

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "remove-campaign-locations-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW);
  recorder.reset();
  recorder.answerQuery(new RegExp(`label\\.name = '${AUDIT_LABEL}'`), [
    { label: { resource_name: AUDIT_LABEL_RN, name: AUDIT_LABEL } },
  ]);
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Campaign 31's live LOCATION criteria. */
function locations(channel: number | string, rows: Array<[number, boolean]>) {
  recorder.answerQuery(/FROM campaign_criterion[\s\S]*campaign\.id = 31\b/, rows.map(([id, negative]) => ({
    campaign: { id: 31, name: "EMEA.ALL.DLP.Example", advertising_channel_type: channel },
    campaign_criterion: { criterion_id: id, negative, type: "LOCATION" },
  })));
}

async function callRaw(args: Record<string, unknown>): Promise<any> {
  const result: any = await client.callTool({ name: TOOL, arguments: { customer_id: CID, campaign_id: "31", ...args } });
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0].text);
}

const removes = () => recorder.callsTo("campaignCriteria.remove").flatMap((c) => c.args[0]);
const campaignLabels = () =>
  recorder.callsTo("campaignLabels.create").flatMap((c) => c.args[0]).filter((op: any) => op.label === AUDIT_LABEL_RN).map((op: any) => op.campaign);

describe("registration", () => {
  it("is a listed tool and a write tool", () => {
    expect(tools.map((t) => t.name)).toContain(TOOL);
    expect(WRITE_TOOLS.has(TOOL)).toBe(true);
  });

  it("schema takes campaign_id, geo_target_ids and confirm, nothing else", () => {
    const t: any = tools.find((x) => x.name === TOOL);
    expect(t.inputSchema.required).toEqual(["campaign_id", "geo_target_ids"]);
    expect(Object.keys(t.inputSchema.properties).sort()).toEqual(["campaign_id", "confirm", "customer_id", "geo_target_ids"]);
    expect(t.inputSchema.additionalProperties).toBe(false);
  });
});

describe("dry run by default", () => {
  it("previews the removal and writes nothing", async () => {
    locations(SEARCH, [[2250, false], [2372, false], [2578, false]]);
    const body = await callRaw({ geo_target_ids: ["2372", "2578"] });
    expect(body.dry_run).toBe(true);
    expect(body.would_remove).toEqual(["2372", "2578"]);
    expect(body.remaining_location_ids).toEqual(["2250"]);
    expect(removes()).toEqual([]);
    expect(campaignLabels()).toEqual([]);
  });
});

describe("confirm: true removes exactly the named locations and labels the campaign", () => {
  it("removes campaign~geo criteria and attaches today's label", async () => {
    locations(SEARCH, [[2250, false], [2372, false], [2578, false], [2752, false]]);
    const body = await callRaw({ geo_target_ids: ["2372", "2578", "2752"], confirm: true });
    expect(body.success).toBe(true);
    expect(removes()).toEqual([
      `customers/${CID}/campaignCriteria/31~2372`,
      `customers/${CID}/campaignCriteria/31~2578`,
      `customers/${CID}/campaignCriteria/31~2752`,
    ]);
    expect(campaignLabels()).toEqual([`customers/${CID}/campaigns/31`]);
    expect(body.audit_label).toBe(AUDIT_LABEL);
  });

  it("accepts a VIDEO-free campaign whose channel comes back as a string enum", async () => {
    locations("SEARCH", [[2250, false], [2222, false]]);
    const body = await callRaw({ geo_target_ids: ["2222"], confirm: true });
    expect(body.success).toBe(true);
    expect(removes()).toEqual([`customers/${CID}/campaignCriteria/31~2222`]);
  });
});

describe("refusals write nothing", () => {
  it("refuses an id that is not a targeted location (absent)", async () => {
    locations(SEARCH, [[2250, false], [2372, false]]);
    const body = await callRaw({ geo_target_ids: ["2578"], confirm: true });
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/2578/);
    expect(removes()).toEqual([]);
  });

  it("refuses an id that is an excluded (negative) location", async () => {
    locations(SEARCH, [[2250, false], [2818, true]]);
    const body = await callRaw({ geo_target_ids: ["2818"], confirm: true });
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/2818/);
    expect(removes()).toEqual([]);
  });

  it("refuses a removal that would leave no targeted location (worldwide)", async () => {
    locations(SEARCH, [[2372, false], [2578, false], [2818, true]]);
    const body = await callRaw({ geo_target_ids: ["2372", "2578"], confirm: true });
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/worldwide|no targeted location/i);
    expect(removes()).toEqual([]);
  });

  it("refuses a VIDEO campaign", async () => {
    locations(VIDEO, [[2250, false], [2372, false]]);
    const body = await callRaw({ geo_target_ids: ["2372"], confirm: true });
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/VIDEO/);
    expect(removes()).toEqual([]);
  });

  it("rejects a non-numeric id before reading anything", async () => {
    locations(SEARCH, [[2250, false], [2372, false]]);
    const result: any = await client.callTool({
      name: TOOL,
      arguments: { customer_id: CID, campaign_id: "31", geo_target_ids: ["2372 OR 1=1"], confirm: true },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/numeric id/);
    expect(recorder.queries().filter((q) => /campaign_criterion/.test(q))).toEqual([]);
    expect(removes()).toEqual([]);
  });
});
