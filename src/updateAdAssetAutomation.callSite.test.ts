/**
 * google_ads_update_ad_asset_automation driven through the real CallTool
 * dispatch: which settings it sends for each ad.
 *
 * The settings field is a list written whole, and Google turns a type left out
 * of the list back on. So the tool must read the ad's settings first and send
 * all of them, changing only the types it was asked to change.
 *
 * The rows below have the shape a live v26 read returned: every type is a
 * number except OVERLAY_TEXT_ON_VIDEOS, which google-ads-api 26.1.0 has no
 * number for and passes through as a string.
 *
 * Containment: GoogleAdsApi and the credential chain are the recording fakes
 * in tests/helpers/recordingGoogleAds.ts and fetch is stubbed to throw.
 */

import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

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

const TOOL = "google_ads_update_ad_asset_automation";
const ANIMATED = "GENERATE_ANIMATED_IMAGES_FROM_OTHER_ASSETS";
const ON = 2;
const OFF = 3;
const rn = (adGroup: number, ad: number) => `customers/${FAKE_CUSTOMER_ID}/adGroupAds/${adGroup}~${ad}`;
const IMAGE_AD = rn(41, 51);
const VIDEO_AD = rn(42, 52);

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "ad-asset-automation-test", version: "0.0.0" }, { capabilities: {} });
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

type Pair = [type: number | string | undefined, status: number | string | undefined];

/** What Google holds for each ad, as [type, status] pairs. */
function adsHold(ads: Record<string, Pair[]>): void {
  recorder.answerQuery(/ad_group_ad_asset_automation_settings\s+FROM ad_group_ad\b/, (gaql) =>
    Object.entries(ads)
      .filter(([name]) => gaql.includes(`'${name}'`))
      .map(([resource_name, pairs]) => ({
        ad_group_ad: {
          resource_name,
          ad_group_ad_asset_automation_settings: pairs.map(([asset_automation_type, asset_automation_status]) => ({
            asset_automation_type,
            asset_automation_status,
          })),
        },
      })),
  );
}

async function call(args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const result: any = await client.callTool({ name: TOOL, arguments: { customer_id: FAKE_CUSTOMER_ID, ...args } });
  return { isError: Boolean(result.isError), text: result.content[0].text };
}

/** Settings sent per ad, after the real v26 proto has encoded and decoded them. */
function sent(): Record<string, Pair[]> {
  const { protos } = createRequire(import.meta.url)("google-ads-node");
  const AdGroupAd = protos.google.ads.googleads.v26.resources.AdGroupAd;
  const writes = recorder.callsTo("mutateResources");
  expect(writes).toHaveLength(1);
  return Object.fromEntries(
    writes[0].args[0].map((op: any) => {
      expect([op.entity, op.operation]).toEqual(["ad_group_ad", "update"]);
      const onWire = AdGroupAd.toObject(AdGroupAd.decode(AdGroupAd.encode(AdGroupAd.fromObject(op.resource)).finish()), { enums: Number });
      return [
        op.resource.resource_name,
        onWire.ad_group_ad_asset_automation_settings.map((s: any) => [s.asset_automation_type, s.asset_automation_status]),
      ];
    }),
  );
}

describe("google_ads_update_ad_asset_automation", () => {
  it("offers animated images in its input schema", () => {
    const schema: any = tools.find((t) => t.name === TOOL)!.inputSchema;
    expect(schema.properties.automation_types.items.enum).toContain(ANIMATED);
  });

  it("turns animated images off and sends the ad's other settings unchanged", async () => {
    adsHold({ [IMAGE_AD]: [[12, OFF], [10, ON], [13, ON], [14, OFF]] });

    const { isError, text } = await call({ ad_ids: [IMAGE_AD], automation_types: [ANIMATED] });

    expect(isError, text).toBe(false);
    expect(sent()).toEqual({ [IMAGE_AD]: [[12, OFF], [10, ON], [13, OFF], [14, OFF]] });
    expect(JSON.parse(text).preserved_settings).toEqual([
      {
        resource_name: IMAGE_AD,
        settings: [
          { type: "GENERATE_VIDEOS_FROM_OTHER_ASSETS", status: "OPTED_OUT" },
          { type: "GENERATE_DESIGN_VERSIONS_FOR_IMAGES", status: "OPTED_IN" },
          { type: "GENERATE_LANDING_PAGE_TEXT", status: "OPTED_OUT" },
        ],
      },
    ]);
  });

  it("keeps text on video, which the library returns as a string", async () => {
    adsHold({ [VIDEO_AD]: [[3, ON], ["OVERLAY_TEXT_ON_VIDEOS", OFF], [4, OFF]] });

    const { isError, text } = await call({ ad_ids: [VIDEO_AD], automation_types: ["GENERATE_VERTICAL_YOUTUBE_VIDEOS"] });

    expect(isError, text).toBe(false);
    expect(sent()).toEqual({ [VIDEO_AD]: [[3, OFF], [16, OFF], [4, OFF]] });
  });

  it("gives each ad its own settings back, not the first ad's", async () => {
    adsHold({ [IMAGE_AD]: [[12, OFF], [13, ON]], [VIDEO_AD]: [[12, ON], [13, ON]] });

    const { isError, text } = await call({ ad_ids: [IMAGE_AD, VIDEO_AD], automation_types: [ANIMATED] });

    expect(isError, text).toBe(false);
    expect(sent()).toEqual({ [IMAGE_AD]: [[12, OFF], [13, OFF]], [VIDEO_AD]: [[12, ON], [13, OFF]] });
  });

  it("adds a requested type the ad does not list yet", async () => {
    adsHold({ [IMAGE_AD]: [[12, OFF]] });

    const { isError, text } = await call({ ad_ids: [IMAGE_AD], automation_types: [ANIMATED], status: "OPTED_IN" });

    expect(isError, text).toBe(false);
    expect(sent()).toEqual({ [IMAGE_AD]: [[12, OFF], [13, ON]] });
  });

  it.each<[string, Pair]>([
    ["a type name this version does not know", ["SOME_FUTURE_AUTOMATION", OFF]],
    ["the UNKNOWN type", [1, OFF]],
    ["no type", [undefined, OFF]],
    ["no usable status", [12, undefined]],
  ])("writes nothing to any ad when one holds a setting with %s", async (_name, odd) => {
    adsHold({ [IMAGE_AD]: [[13, ON]], [VIDEO_AD]: [[13, ON], odd] });

    const { isError, text } = await call({ ad_ids: [IMAGE_AD, VIDEO_AD], automation_types: [ANIMATED] });

    expect(isError).toBe(true);
    expect(text).toContain(VIDEO_AD);
    expect(recorder.writes()).toEqual([]);
  });

  it("writes nothing when an ad's current settings cannot be read", async () => {
    adsHold({ [IMAGE_AD]: [[13, ON]] });

    const { isError, text } = await call({ ad_ids: [IMAGE_AD, VIDEO_AD], automation_types: [ANIMATED] });

    expect(isError).toBe(true);
    expect(text).toContain(`could not read the current settings of ${VIDEO_AD}`);
    expect(recorder.writes()).toEqual([]);
  });

  it("refuses a malformed resource name before any query", async () => {
    const { isError, text } = await call({ ad_ids: [`${IMAGE_AD}' OR 1=1`], automation_types: [ANIMATED] });

    expect(isError).toBe(true);
    expect(text).toContain("Not an ad_group_ad resource name");
    expect(recorder.calls).toEqual([]);
  });
});
