/**
 * google_ads_update_campaign_audience_mode and
 * google_ads_attach_campaign_user_list, plus the TARGETING half of
 * google_ads_attach_user_list_audience, driven through the real CallTool
 * dispatch.
 *
 * Campaign targeting state is kept by a small stand-in for Google: each
 * recorded update is encoded with the real proto (so a key the API lacks, like
 * `target_all`, is dropped as on the wire) and applied as targeting_setting.proto
 * documents: target_restrictions replaces the whole list; an ADD operation
 * replaces only its own dimension.
 *
 * Containment: as in claudeLabel.callSite.test.ts, nothing reaches Google Ads,
 * the network, the credentials file or the Keychain.
 */

import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

import { recorder, FAKE_CUSTOMER_ID as CID } from "../tests/helpers/recordingGoogleAds.js";
import { requireGoogleAdsApiBuild } from "../tests/helpers/googleAdsApiInternals.js";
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

const MODE_TOOL = "google_ads_update_campaign_audience_mode";
const ATTACH_TOOL = "google_ads_attach_campaign_user_list";
const AUDIT_LABEL = "claude-11-21-26";
const AUDIENCE = 3;
const PLACEMENT = 7;
const LIST_RN = `customers/${CID}/userLists/81`;

const { protos } = createRequire(import.meta.url)("google-ads-node");
const { googleAdsVersion } = requireGoogleAdsApiBuild("version.js");
const TargetingSetting = protos.google.ads.googleads[googleAdsVersion].common.TargetingSetting;

type Restriction = { targeting_dimension: number; bid_only?: boolean };

/** What Google would hold after `updates` on a resource that started with `start`. */
function afterUpdates(service: "campaigns" | "adGroups", id: string, start: Restriction[]): Restriction[] {
  let list = start.map((r) => ({ ...r }));
  for (const c of recorder.callsTo(`${service}.update`)) {
    for (const op of c.args[0]) {
      if (op.resource_name !== `customers/${CID}/${service}/${id}` || !op.targeting_setting) continue;
      const wire = TargetingSetting.toObject(
        TargetingSetting.decode(TargetingSetting.encode(TargetingSetting.fromObject(op.targeting_setting)).finish()),
      );
      if ("target_restrictions" in op.targeting_setting) list = wire.target_restrictions ?? [];
      for (const o of wire.target_restriction_operations ?? []) {
        list = list.filter((r) => r.targeting_dimension !== o.value.targeting_dimension);
        if (o.operator === 2) list.push(o.value);
      }
    }
  }
  return list;
}

const CAMPAIGNS: Record<string, { name: string; restrictions: Restriction[] }> = {
  "31": { name: "Observed", restrictions: [{ targeting_dimension: PLACEMENT, bid_only: true }, { targeting_dimension: AUDIENCE, bid_only: true }] },
  "32": { name: "Targeted", restrictions: [{ targeting_dimension: PLACEMENT, bid_only: true }, { targeting_dimension: AUDIENCE, bid_only: false }] },
  "33": { name: "No entry", restrictions: [] },
};

let client: Client;
let criteria: any[];

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "campaign-audience-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-21T20:00:00Z"));
  vi.stubEnv("GOOGLE_ADS_MCP_WRITE", "true");
  recorder.reset();
  criteria = [];
  recorder.answerQuery(/FROM campaign_label/, []);
  recorder.answerQuery(/FROM campaign_criterion/, () => criteria);
  recorder.answerQuery(/FROM user_list/, (q) => (/IN \(81\)/.test(q) ? [{ user_list: { id: 81, name: "Suppression", type: 7 } }] : []));
  recorder.answerQuery(/FROM campaign\s/, (q) => {
    const ids = q.match(/campaign\.id IN \(([\d,\s]+)\)/)![1].split(",").map((s) => s.trim());
    return ids.filter((id) => CAMPAIGNS[id]).map((id) => ({
      campaign: {
        id: Number(id),
        name: CAMPAIGNS[id].name,
        status: 2,
        targeting_setting: { target_restrictions: afterUpdates("campaigns", id, CAMPAIGNS[id].restrictions) },
      },
    }));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function raw(name: string, args: Record<string, unknown>) {
  const result: any = await client.callTool({ name, arguments: { customer_id: CID, ...args } });
  return { isError: !!result.isError, text: result.content[0].text as string };
}
async function ok(name: string, args: Record<string, unknown>): Promise<any> {
  const r = await raw(name, args);
  expect(r.isError, r.text).toBe(false);
  return JSON.parse(r.text);
}
async function refused(name: string, args: Record<string, unknown>, match: RegExp) {
  const r = await raw(name, args);
  expect(r.isError, r.text).toBe(true);
  expect(r.text).toMatch(match);
  expect(recorder.writes()).toEqual([]);
}
const labelled = () => recorder.callsTo("campaignLabels.create").flatMap((c) => c.args[0]).map((o: any) => o.campaign);

describe(MODE_TOOL, () => {
  it("is a dry run unless confirm is true: names the campaign, shows old and new, writes nothing", async () => {
    for (const confirm of [undefined, false, "true"]) {
      const body = await ok(MODE_TOOL, { campaign_ids: ["32"], mode: "OBSERVATION", ...(confirm === undefined ? {} : { confirm }) }).catch((e) => {
        if (confirm === "true") return null; // refused by the schema: also no write
        throw e;
      });
      if (body) {
        expect(body).toMatchObject({ dry_run: true, label: AUDIT_LABEL });
        expect(body.campaigns).toEqual([
          {
            id: "32",
            name: "Targeted",
            status: "ENABLED",
            current_mode: "TARGETING",
            new_mode: "OBSERVATION",
            will_change: true,
            other_restrictions_kept: [{ targeting_dimension: "PLACEMENT", bid_only: true }],
          },
        ]);
      }
      expect(recorder.writes()).toEqual([]);
    }
  });

  it("keeps every non-AUDIENCE restriction unchanged", async () => {
    const body = await ok(MODE_TOOL, { campaign_ids: ["32"], mode: "OBSERVATION", confirm: true });
    expect(afterUpdates("campaigns", "32", CAMPAIGNS["32"].restrictions)).toEqual([
      { targeting_dimension: PLACEMENT, bid_only: true },
      { targeting_dimension: AUDIENCE, bid_only: true },
    ]);
    expect(body).toMatchObject({ success: true, all_match: true, audit_label: AUDIT_LABEL });
    expect(body.campaigns[0]).toMatchObject({ name: "Targeted", before: "TARGETING", after: "OBSERVATION", other_restrictions_unchanged: true });
  });

  it("can set TARGETING, with a delivery warning", async () => {
    const body = await ok(MODE_TOOL, { campaign_ids: ["31"], mode: "TARGETING", confirm: true });
    expect(body.campaigns[0]).toMatchObject({ before: "OBSERVATION", after: "TARGETING" });
    expect(body.warning).toMatch(/restrict/i);
  });

  it("writes and labels only the campaigns that change", async () => {
    await ok(MODE_TOOL, { campaign_ids: ["31", "32", "33"], mode: "OBSERVATION", confirm: true });
    const changed = [`customers/${CID}/campaigns/32`, `customers/${CID}/campaigns/33`];
    expect(recorder.callsTo("campaigns.update").flatMap((c) => c.args[0]).map((o: any) => o.resource_name)).toEqual(changed);
    expect(labelled()).toEqual(changed);
  });

  it("writes nothing when every campaign is already in the mode", async () => {
    const body = await ok(MODE_TOOL, { campaign_ids: ["31"], mode: "OBSERVATION", confirm: true });
    expect(body.all_match).toBe(true);
    expect(recorder.writes()).toEqual([]);
  });

  it("refuses on expected_old mismatch, naming the campaign", async () => {
    await refused(MODE_TOOL, { campaign_ids: ["32", "33"], mode: "OBSERVATION", expected_old: "TARGETING", confirm: true }, /No entry.*NOT_SET/);
  });

  it("refuses an unknown campaign, a malformed id and an empty list", async () => {
    await refused(MODE_TOOL, { campaign_ids: ["32", "99"], mode: "OBSERVATION", confirm: true }, /not found.*99/);
    await refused(MODE_TOOL, { campaign_ids: ["32 OR 1=1"], mode: "OBSERVATION", confirm: true }, /numeric id/);
    await refused(MODE_TOOL, { campaign_ids: [], mode: "OBSERVATION", confirm: true }, /campaign_ids/);
  });
});

describe(ATTACH_TOOL, () => {
  it("is a dry run by default: names campaign and list, shows old and new, writes nothing", async () => {
    const body = await ok(ATTACH_TOOL, { campaign_ids: ["31"], user_list_id: "81", negative: true });
    expect(body).toMatchObject({ dry_run: true, user_list: { id: "81", name: "Suppression" }, label: AUDIT_LABEL });
    expect(body.campaigns).toEqual([
      { id: "31", name: "Observed", status: "ENABLED", audience_mode: "OBSERVATION", current: "NOT_ATTACHED", new: "EXCLUDED", will_change: true },
    ]);
    expect(recorder.writes()).toEqual([]);
  });

  it("negative: true creates an exclusion, whatever the mode, and labels the campaign", async () => {
    const body = await ok(ATTACH_TOOL, { campaign_ids: ["32"], user_list_id: "81", negative: true, confirm: true });
    expect(recorder.callsTo("campaignCriteria.create").map((c) => c.args[0])).toEqual([
      [{ campaign: `customers/${CID}/campaigns/32`, user_list: { user_list: LIST_RN }, negative: true }],
    ]);
    expect(labelled()).toEqual([`customers/${CID}/campaigns/32`]);
    expect(body).toMatchObject({ success: true, audit_label: AUDIT_LABEL });
  });

  it("attaches positively in Observation mode without touching the targeting setting", async () => {
    await ok(ATTACH_TOOL, { campaign_ids: ["31"], user_list_id: "81", confirm: true });
    expect(recorder.callsTo("campaignCriteria.create")[0].args[0][0].negative).toBe(false);
    expect(recorder.callsTo("campaigns.update")).toEqual([]);
  });

  it.each([
    ["32", /Targeted.*TARGETING/],
    ["33", /No entry.*NOT_SET/],
  ])("refuses a positive attach on campaign %s, which would restrict delivery", async (id, match) => {
    // 31 is fine on its own: one bad campaign refuses the whole call.
    await refused(ATTACH_TOOL, { campaign_ids: ["31", id], user_list_id: "81", confirm: true }, match);
    const preview = await ok(ATTACH_TOOL, { campaign_ids: ["31", id], user_list_id: "81" });
    expect(preview.would_refuse).toMatch(match);
  });

  it("accept_restricted_delivery: true lets a positive attach through", async () => {
    await ok(ATTACH_TOOL, { campaign_ids: ["32"], user_list_id: "81", accept_restricted_delivery: true, confirm: true });
    expect(recorder.callsTo("campaignCriteria.create")).toHaveLength(1);
  });

  it("skips a campaign that already has the list and refuses one that has it the other way round", async () => {
    const crit = (negative: boolean) => ({ campaign: { id: 31 }, campaign_criterion: { negative, user_list: { user_list: LIST_RN } } });
    criteria = [crit(true)];
    const body = await ok(ATTACH_TOOL, { campaign_ids: ["31", "32"], user_list_id: "81", negative: true, confirm: true });
    expect(recorder.callsTo("campaignCriteria.create").flatMap((c) => c.args[0]).map((o: any) => o.campaign)).toEqual([`customers/${CID}/campaigns/32`]);
    expect(body.campaigns[0]).toMatchObject({ before: "EXCLUDED", changed: false });
    recorder.calls = [];
    criteria = [crit(false)];
    await refused(ATTACH_TOOL, { campaign_ids: ["31"], user_list_id: "81", negative: true, confirm: true }, /already ATTACHED.*Observed/);
  });

  it("refuses an unknown user list", async () => {
    await refused(ATTACH_TOOL, { campaign_ids: ["31"], user_list_id: "82", negative: true, confirm: true }, /user list.*82.*not found/i);
  });
});

describe("google_ads_attach_user_list_audience TARGETING", () => {
  it("sends bid_only: false for AUDIENCE and keeps the ad group's other restrictions", async () => {
    await ok("google_ads_attach_user_list_audience", { ad_group_ids: ["41"], user_list_id: "81", mode: "TARGETING", confirm: true });
    expect(JSON.stringify(recorder.callsTo("adGroups.update")[0].args)).not.toContain("target_all");
    expect(afterUpdates("adGroups", "41", [{ targeting_dimension: PLACEMENT, bid_only: true }])).toEqual([
      { targeting_dimension: PLACEMENT, bid_only: true },
      { targeting_dimension: AUDIENCE, bid_only: false },
    ]);
  });
});
