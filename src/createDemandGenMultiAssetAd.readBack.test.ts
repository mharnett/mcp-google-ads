/**
 * google_ads_create_demand_gen_multi_asset_ad never reports success for an ad
 * that is missing an asset the caller asked for.
 *
 * Root cause this guards (2026-08-03, 20 ads): DemandGenMultiAssetAdInfo has no
 * `videos` field, so the client library dropped video_asset_ids on the wire
 * and Google created image-only ads while the tool reported success. Now:
 *   1. video_asset_ids is refused before anything is created;
 *   2. every create is read back with GAQL and fails loudly when a requested
 *      image or logo asset is not on the saved ad.
 *
 * The recording fake stores each created ad by encoding it with the real
 * AdGroupAd proto, so the read-back sees what Google would have saved.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts and fetch is stubbed to throw.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { recorder, FAKE_CUSTOMER_ID } from "../tests/helpers/recordingGoogleAds.js";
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

const TOOL = "google_ads_create_demand_gen_multi_asset_ad";
const READ_BACK = /FROM\s+ad_group_ad\s+WHERE\s+ad_group_ad\.resource_name/i;
const CREATED_RN = `customers/${FAKE_CUSTOMER_ID}/adGroupAds/111~222`;

const BASE_ARGS = {
  customer_id: FAKE_CUSTOMER_ID,
  ad_group_id: "111",
  final_urls: ["https://example.com/"],
  business_name: "Example Org",
  call_to_action: "LEARN_MORE",
  marketing_image_asset_ids: ["123"],
  square_marketing_image_asset_ids: ["124"],
  headlines: ["Headline 1", "Headline 2"],
  descriptions: ["Description 1", "Description 2"],
};

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "dg-read-back-test", version: "0.0.0" }, { capabilities: {} });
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

async function create(extra: Record<string, unknown>): Promise<any> {
  const result: any = await client.callTool({ name: TOOL, arguments: { ...BASE_ARGS, ...extra } });
  return JSON.parse(result.content[0].text);
}

describe("google_ads_create_demand_gen_multi_asset_ad: videos are refused, never dropped", () => {
  it("refuses video_asset_ids, names the video ad tool, and creates nothing", async () => {
    const body = await create({ video_asset_ids: ["999"] });

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/video_asset_ids cannot be set on a Demand Gen multi-asset ad/);
    expect(body.error).toMatch(/google_ads_create_demand_gen_video_responsive_ad/);
    expect(body.error).toMatch(/Nothing was created/);
    expect(recorder.writes()).toEqual([]);
  });

  it("a video-only multi-asset ad (no landscape or square image) is refused before the API", async () => {
    const body = await create({ marketing_image_asset_ids: [], square_marketing_image_asset_ids: [] });

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/marketing_image_asset_ids or square_marketing_image_asset_ids/);
    expect(recorder.writes()).toEqual([]);
  });

  it("the payload never carries a videos key", async () => {
    const body = await create({});
    expect(body.success, JSON.stringify(body)).toBe(true);
    const op: any = recorder.callsTo("mutateResources")[0].args[0][0];
    expect(Object.keys(op.resource.ad.demand_gen_multi_asset_ad)).not.toContain("videos");
  });
});

describe("google_ads_create_demand_gen_multi_asset_ad: every create is read back", () => {
  it("reads the created ad back after the create and reports the verified assets", async () => {
    const body = await create({});

    expect(body.success, JSON.stringify(body)).toBe(true);
    const reads = recorder.queries().filter((q) => READ_BACK.test(q));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain(`'${CREATED_RN}'`);
    const readAt = recorder.calls.findIndex((c) => c.method === "query" && READ_BACK.test(String(c.args[0])));
    const createAt = recorder.calls.findIndex((c) => c.method === "mutateResources");
    expect(readAt).toBeGreaterThan(createAt);
    expect(body.read_back).toEqual({ verified: true, missing: [] });
  });

  it("fails loudly, naming the ad and the missing asset, when Google saved fewer assets than asked", async () => {
    recorder.answerQuery(READ_BACK, () => [
      {
        ad_group_ad: {
          resource_name: CREATED_RN,
          ad: { id: "222", demand_gen_multi_asset_ad: { marketing_images: [{ asset: `customers/${FAKE_CUSTOMER_ID}/assets/123` }] } },
        },
      },
    ]);

    const body = await create({});

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/ad 222/);
    expect(body.error).toMatch(/square_marketing_images: 124/);
    expect(body.error).toMatch(/PAUSED/);
    expect(body.error).toMatch(/not removed/);
    expect(body.ad_id).toBe("222");
    expect(body.resource_name).toBe(CREATED_RN);
  });

  it("fails loudly when the read-back returns no row", async () => {
    recorder.answerQuery(READ_BACK, () => []);

    const body = await create({});

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/could not be read back/);
    expect(body.ad_id).toBe("222");
  });

  it("fails loudly when the read-back query errors", async () => {
    recorder.answerQuery(READ_BACK, () => {
      throw new Error("INTERNAL_ERROR: try again");
    });

    const body = await create({});

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/could not be read back.*INTERNAL_ERROR/s);
  });
});

describe("google_ads_create_demand_gen_multi_asset_ad: schema contract", () => {
  it("does not advertise video_asset_ids, and marketing images stay optional per field", () => {
    const tool = tools.find((t) => t.name === TOOL);
    const schema: any = tool?.inputSchema;
    expect(schema?.additionalProperties).toBe(false);
    expect(schema?.properties).not.toHaveProperty("video_asset_ids");
    expect(tool?.description).not.toMatch(/video-only/i);
    expect(tool?.description).toMatch(/google_ads_create_demand_gen_video_responsive_ad/);
  });
});
