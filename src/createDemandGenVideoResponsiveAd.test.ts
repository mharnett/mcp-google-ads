/**
 * google_ads_create_demand_gen_video_responsive_ad: the Demand Gen ad type that
 * can actually carry videos (DemandGenVideoResponsiveAdInfo). Multi-asset ads
 * have no video field, so videos sent there were silently dropped.
 *
 * Drives the real CallTool dispatch in src/index.ts with writes enabled. The
 * recording fake stores each created ad by encoding it with the real AdGroupAd
 * proto, so a payload key the proto doesn't have is dropped here as on the wire.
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
import { WRITE_TOOLS } from "./writeGate.js";
import { WRITE_TOOL_GUARDS } from "./writeGuards.js";

vi.mock("google-ads-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("google-ads-api")>()),
  GoogleAdsApi: (await import("../tests/helpers/recordingGoogleAds.js")).FakeGoogleAdsApi,
}));
vi.mock("./credentials.js", async (importOriginal) =>
  (await import("../tests/helpers/recordingGoogleAds.js")).fakeCredentialsModule(
    await importOriginal<typeof import("./credentials.js")>(),
  ),
);

const TOOL = "google_ads_create_demand_gen_video_responsive_ad";
const ASSET_READ = /FROM\s+asset\s+WHERE\s+asset\.id\s+IN/i;
const READ_BACK = /FROM\s+ad_group_ad\s+WHERE\s+ad_group_ad\.resource_name/i;
const CREATED_RN = `customers/${FAKE_CUSTOMER_ID}/adGroupAds/111~222`;
const A = (id: string) => ({ asset: `customers/${FAKE_CUSTOMER_ID}/assets/${id}` });

const BASE_ARGS = {
  customer_id: FAKE_CUSTOMER_ID,
  ad_group_id: "111",
  name: "Example DG video",
  final_urls: ["https://example.com/"],
  business_name: "Example Org",
  video_asset_ids: ["501", "502"],
  logo_image_asset_ids: ["601"],
  call_to_action_asset_ids: ["701"],
  headlines: ["Short headline"],
  long_headlines: ["A longer headline for the video ad"],
  descriptions: ["Description one"],
  allow_person_photo_logos: true,
};

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "dg-video-ad-test", version: "0.0.0" }, { capabilities: {} });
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

const createOps = () =>
  recorder
    .callsTo("mutateResources")
    .flatMap((c) => c.args[0])
    .filter((op: any) => op.operation === "create");

describe("google_ads_create_demand_gen_video_responsive_ad: payload", () => {
  it("creates one PAUSED ad_group_ad whose demand_gen_video_responsive_ad carries the videos", async () => {
    const body = await create({ breadcrumb1: "dlp", breadcrumb2: "demo", companion_banner_asset_ids: ["801"] });

    expect(body.success, JSON.stringify(body)).toBe(true);
    const ops = createOps();
    expect(ops).toHaveLength(1);
    expect(ops[0].entity).toBe("ad_group_ad");
    const res = ops[0].resource;
    expect(res.ad_group).toBe(`customers/${FAKE_CUSTOMER_ID}/adGroups/111`);
    expect(res.status).toBe(3); // PAUSED
    expect(res.ad.name).toBe("Example DG video");
    expect(res.ad.final_urls).toEqual(["https://example.com/"]);
    expect(res.ad.demand_gen_video_responsive_ad).toEqual({
      videos: [A("501"), A("502")],
      logo_images: [A("601")],
      companion_banners: [A("801")],
      call_to_actions: [A("701")],
      business_name: { text: "Example Org" },
      headlines: [{ text: "Short headline" }],
      long_headlines: [{ text: "A longer headline for the video ad" }],
      descriptions: [{ text: "Description one" }],
      breadcrumb1: "dlp",
      breadcrumb2: "demo",
    });
    expect(res.ad).not.toHaveProperty("demand_gen_multi_asset_ad");
  });

  it("every payload key survives the real proto encoding (nothing dropped on the wire)", async () => {
    const body = await create({ breadcrumb1: "dlp", companion_banner_asset_ids: ["801"] });

    expect(body.success, JSON.stringify(body)).toBe(true);
    const sent = createOps()[0].resource.ad.demand_gen_video_responsive_ad;
    const stored = recorder.storedAdGroupAds.get(CREATED_RN)?.ad?.demand_gen_video_responsive_ad;
    expect(Object.keys(stored ?? {}).sort()).toEqual(Object.keys(sent).sort());
  });
});

describe("google_ads_create_demand_gen_video_responsive_ad: refusals before the API", () => {
  it.each([
    ["no videos", { video_asset_ids: [] }, /video_asset_ids.*at least one/i],
    ["no logo", { logo_image_asset_ids: [] }, /logo_image_asset_ids.*at least one/i],
    ["blank business name", { business_name: "  " }, /business_name is required/],
    ["no final URL", { final_urls: [] }, /final URL/i],
    ["two companion banners", { companion_banner_asset_ids: ["801", "802"] }, /companion_banner_asset_ids.*one/i],
    ["a non-numeric asset id", { video_asset_ids: ["abc"] }, /video_asset_ids.*numeric/i],
  ])("refuses %s and creates nothing", async (_label, extra, message) => {
    const body = await create(extra);

    expect(body.success).toBe(false);
    expect(body.error).toMatch(message);
    expect(recorder.writes()).toEqual([]);
  });

  it("refuses an ad group outside a Demand Gen campaign", async () => {
    recorder.answerQuery(/FROM\s+ad_group\s+WHERE\s+ad_group\.id/i, () => [
      { ad_group: { id: 111, type: "SEARCH_STANDARD" }, campaign: { advertising_channel_type: "SEARCH" } },
    ]);

    const body = await create({});

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/not a Demand Gen ad group/);
    expect(recorder.writes()).toEqual([]);
  });

  it("runs the person-photo logo name check unless allow_person_photo_logos is set", async () => {
    recorder.answerQuery(ASSET_READ, () => [{ asset: { id: 601, name: "WomanHoldingPhone", type: "IMAGE" } }]);

    const body = await create({ allow_person_photo_logos: false });

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/WomanHoldingPhone/);
    expect(recorder.writes()).toEqual([]);
  });
});

describe("google_ads_create_demand_gen_video_responsive_ad: read-back", () => {
  it("reads the created ad back and reports every requested asset verified", async () => {
    const body = await create({});

    expect(body.success, JSON.stringify(body)).toBe(true);
    expect(body.ad_id).toBe("222");
    expect(body.read_back).toEqual({ verified: true, missing: [] });
    const read = recorder.queries().find((q) => READ_BACK.test(q)) ?? "";
    expect(read).toContain("ad_group_ad.ad.demand_gen_video_responsive_ad.videos");
    expect(read).toContain(`'${CREATED_RN}'`);
  });

  it("fails loudly with the ad id when a requested video is not on the saved ad", async () => {
    recorder.answerQuery(READ_BACK, () => [
      {
        ad_group_ad: {
          resource_name: CREATED_RN,
          ad: {
            id: "222",
            demand_gen_video_responsive_ad: { videos: [A("501")], logo_images: [A("601")], call_to_actions: [A("701")] },
          },
        },
      },
    ]);

    const body = await create({});

    expect(body.success).toBe(false);
    expect(body.error).toMatch(/videos: 502/);
    expect(body.ad_created).toBe(true);
    expect(body.ad_id).toBe("222");
  });
});

describe("google_ads_create_demand_gen_video_responsive_ad: validate_only", () => {
  it("sends the create with validate_only and makes no other write or read-back", async () => {
    const body = await create({ validate_only: true });

    expect(body.success, JSON.stringify(body)).toBe(true);
    expect(body.validate_only).toBe(true);
    expect(body.passed).toBe(true);
    const mutates = recorder.callsTo("mutateResources");
    expect(mutates).toHaveLength(1);
    expect(mutates[0].args[1]).toMatchObject({ validate_only: true });
    expect(recorder.writes()).toHaveLength(1);
    expect(recorder.queries().filter((q) => READ_BACK.test(q))).toEqual([]);
  });
});

describe("google_ads_create_demand_gen_video_responsive_ad: schema contract", () => {
  const tool = tools.find((t) => t.name === TOOL);
  const schema: any = tool?.inputSchema;

  it("is registered as a write tool with a URL-linted final_urls", () => {
    expect(tool).toBeDefined();
    expect(WRITE_TOOLS.has(TOOL)).toBe(true);
    expect(WRITE_TOOL_GUARDS[TOOL]?.url_lint?.fields).toEqual(["final_urls"]);
  });

  it("declares the fields, requires what the API requires, and allows no extra keys", () => {
    expect(schema?.additionalProperties).toBe(false);
    expect([...(schema?.required ?? [])].sort()).toEqual(
      ["ad_group_id", "business_name", "customer_id", "final_urls", "logo_image_asset_ids", "video_asset_ids"].sort()
    );
    const arrays = [
      "final_urls",
      "video_asset_ids",
      "logo_image_asset_ids",
      "companion_banner_asset_ids",
      "call_to_action_asset_ids",
      "headlines",
      "long_headlines",
      "descriptions",
      "labels",
    ];
    for (const key of arrays) expect(schema?.properties?.[key]?.type, key).toBe("array");
    for (const key of ["customer_id", "ad_group_id", "name", "business_name", "breadcrumb1", "breadcrumb2", "reason"]) {
      expect(schema?.properties?.[key]?.type, key).toBe("string");
    }
    for (const key of ["validate_only", "allow_person_photo_logos", "confirm_override"]) {
      expect(schema?.properties?.[key]?.type, key).toBe("boolean");
    }
  });
});
