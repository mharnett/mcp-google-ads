/**
 * An empty list in an update clears the field from google-ads-api 26 on.
 *
 * In 24.1 the library dropped an empty array from the update mask, so
 * `url_custom_parameters: []` on google_ads_update_campaign_tracking was a
 * silent no-op. In 26.1 it is in the mask and wipes the campaign's custom
 * parameters. Mark (2026-12-15): refuse an empty list unless the call says
 * `clear_lists: true`.
 *
 * google_ads_update_asset_urls already refuses `final_urls: []` at its input
 * normalizer; these tests pin that, and pin the same refusal one layer down in
 * GoogleAdsManager.updateAssetUrls so a direct caller can't clear an asset's
 * URLs either.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts and fetch is stubbed to throw, so
 * nothing here reaches Google Ads, the network, the credentials file or the
 * Keychain.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { recorder, FAKE_CUSTOMER_ID } from "../tests/helpers/recordingGoogleAds.js";
import { GoogleAdsManager, server } from "./index.js";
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

const CID = FAKE_CUSTOMER_ID;
const CAMPAIGN_ID = "111";
const LIVE_PARAMS = [{ key: "campaign", value: "brand" }];

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "empty-list-guard-call-site-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
  recorder.reset();
  recorder.answerQuery(/FROM campaign\b/, [
    {
      campaign: {
        id: CAMPAIGN_ID,
        name: "Brand Search",
        final_url_suffix: "",
        tracking_url_template: "",
        url_custom_parameters: LIVE_PARAMS,
      },
    },
  ]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function call(name: string, args: Record<string, unknown>): Promise<any> {
  return client.callTool({ name, arguments: { customer_id: CID, ...args } });
}

function campaignUpdates(): any[] {
  return recorder.callsTo("campaigns.update").flatMap((c) => c.args[0]);
}

describe("google_ads_update_campaign_tracking: empty url_custom_parameters", () => {
  const TOOL = "google_ads_update_campaign_tracking";

  it("refuses an empty list without clear_lists and writes nothing", async () => {
    const result = await call(TOOL, { campaign_id: CAMPAIGN_ID, url_custom_parameters: [] });
    const text = result.content?.[0]?.text ?? "";
    expect(text).toMatch(/clear_lists/);
    expect(text).toMatch(/url_custom_parameters/);
    expect(campaignUpdates()).toEqual([]);
    expect(recorder.writes()).toEqual([]);
  });

  it("clears the parameters when clear_lists is true", async () => {
    const result = await call(TOOL, { campaign_id: CAMPAIGN_ID, url_custom_parameters: [], clear_lists: true });
    expect(result.isError, result.content?.[0]?.text).toBeFalsy();
    const ops = campaignUpdates();
    expect(ops).toHaveLength(1);
    expect(ops[0].url_custom_parameters).toEqual([]);
  });

  it("writes a non-empty list without clear_lists (control)", async () => {
    const params = [{ key: "campaign", value: "brand2" }];
    const result = await call(TOOL, { campaign_id: CAMPAIGN_ID, url_custom_parameters: params });
    expect(result.isError, result.content?.[0]?.text).toBeFalsy();
    const ops = campaignUpdates();
    expect(ops).toHaveLength(1);
    expect(ops[0].url_custom_parameters).toEqual(params);
  });

  it("leaves the parameters out of the update when they are omitted", async () => {
    const result = await call(TOOL, { campaign_id: CAMPAIGN_ID, final_url_suffix: "utm_source=google" });
    expect(result.isError, result.content?.[0]?.text).toBeFalsy();
    const ops = campaignUpdates();
    expect(ops).toHaveLength(1);
    expect("url_custom_parameters" in ops[0]).toBe(false);
  });

  it("declares clear_lists as a boolean in the tool schema", () => {
    const tool = tools.find((t: any) => t.name === TOOL) as any;
    expect(tool.inputSchema.properties.clear_lists?.type).toBe("boolean");
  });
});

describe("google_ads_update_asset_urls: empty final_urls", () => {
  const TOOL = "google_ads_update_asset_urls";

  it("refuses an empty list at the tool, even with confirm", async () => {
    const result = await call(TOOL, { confirm: true, updates: [{ asset_id: "501", final_urls: [] }] });
    expect(result.content?.[0]?.text ?? "").toMatch(/non-empty/);
    expect(recorder.writes()).toEqual([]);
  });

  it("GoogleAdsManager.updateAssetUrls refuses an empty list before any write", async () => {
    const writes: any[] = [];
    const customer: any = {
      query: async () => [{ asset: { id: "501", name: "SL", final_urls: ["https://a.example/old"] } }],
      assets: { update: async (ops: any) => { writes.push(ops); return { results: [] }; } },
    };
    const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
    (mgr as any).config = { defaults: {} };
    (mgr as any).getCustomer = () => customer;
    await expect(mgr.updateAssetUrls(CID, [{ asset_id: "501", final_urls: [] }])).rejects.toThrow(/final_urls/);
    expect(writes).toEqual([]);
  });

  it("GoogleAdsManager.updateAssetUrls writes a non-empty list (control)", async () => {
    const writes: any[] = [];
    const customer: any = {
      query: async () => [{ asset: { id: "501", name: "SL", final_urls: ["https://a.example/old"] } }],
      assets: { update: async (ops: any) => { writes.push(ops); return { results: [] }; } },
    };
    const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
    (mgr as any).config = { defaults: {} };
    (mgr as any).getCustomer = () => customer;
    (mgr as any).urlWriteGuard = async () => ({ report: {}, logOverride: async () => ({}) });
    await mgr.updateAssetUrls(CID, [{ asset_id: "501", final_urls: ["https://a.example/new"] }]);
    expect(writes).toHaveLength(1);
  });
});
