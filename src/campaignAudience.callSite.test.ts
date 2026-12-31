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
  const updates = [
    ...recorder.callsTo(`${service}.update`).flatMap((c) => c.args[0]),
    ...recorder.callsTo("mutateResources").flatMap((c) => c.args[0]).filter((o: any) => o.operation === "update").map((o: any) => o.resource),
  ];
  for (const op of updates) {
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
  return list;
}

const CAMPAIGNS: Record<string, { name: string; restrictions: Restriction[] }> = {
  "31": { name: "Observed", restrictions: [{ targeting_dimension: PLACEMENT, bid_only: true }, { targeting_dimension: AUDIENCE, bid_only: true }] },
  "32": { name: "Targeted", restrictions: [{ targeting_dimension: PLACEMENT, bid_only: true }, { targeting_dimension: AUDIENCE, bid_only: false }] },
  "33": { name: "No entry", restrictions: [] },
};

const AD_GROUPS: Record<string, { name: string; campaign: string; restrictions: Restriction[] }> = {
  "41": { name: "Unset", campaign: "33", restrictions: [{ targeting_dimension: PLACEMENT, bid_only: true }] },
  "42": { name: "Observed AG", campaign: "33", restrictions: [{ targeting_dimension: AUDIENCE, bid_only: true }] },
  "43": { name: "Targeted AG", campaign: "33", restrictions: [{ targeting_dimension: AUDIENCE, bid_only: false }] },
  "44": { name: "Campaign observes", campaign: "31", restrictions: [] },
  "45": { name: "Campaign targets", campaign: "32", restrictions: [] },
};

let client: Client;
let criteria: any[];
let adGroupAudiences: any[];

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
  adGroupAudiences = [];
  recorder.answerQuery(/FROM ad_group_label/, []);
  recorder.answerQuery(/FROM ad_group_criterion/, () => adGroupAudiences);
  recorder.answerQuery(/FROM ad_group\s/, (q) => {
    const ids = q.match(/ad_group\.id IN \(([\d,\s]+)\)/)![1].split(",").map((s) => s.trim());
    return ids.filter((id) => AD_GROUPS[id]).map((id) => ({
      ad_group: { id: Number(id), name: AD_GROUPS[id].name, targeting_setting: { target_restrictions: afterUpdates("adGroups", id, AD_GROUPS[id].restrictions) } },
      campaign: {
        id: Number(AD_GROUPS[id].campaign),
        name: CAMPAIGNS[AD_GROUPS[id].campaign].name,
        targeting_setting: { target_restrictions: CAMPAIGNS[AD_GROUPS[id].campaign].restrictions },
      },
    }));
  });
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

const AG_TOOL = "google_ads_attach_user_list_audience";

describe(`${AG_TOOL} TARGETING`, () => {
  const target = (ids: string[], extra: Record<string, unknown> = { confirm: true }) => ({ ad_group_ids: ids, user_list_id: "81", mode: "TARGETING", ...extra });

  it("sets bid_only: false in the same atomic mutate as the attach, setting first, and keeps other restrictions", async () => {
    const body = await ok(AG_TOOL, target(["41", "42"]));
    expect(recorder.callsTo("adGroupCriteria.create")).toEqual([]);
    expect(recorder.callsTo("adGroups.update")).toEqual([]);
    const calls = recorder.callsTo("mutateResources");
    expect(calls).toHaveLength(1);
    expect(calls[0].args[1]).toMatchObject({ partial_failure: false });
    expect(calls[0].args[0].map((o: any) => [o.entity, o.operation, o.resource.resource_name ?? o.resource.ad_group])).toEqual([
      ["ad_group", "update", `customers/${CID}/adGroups/41`],
      ["ad_group", "update", `customers/${CID}/adGroups/42`],
      ["ad_group_criterion", "create", `customers/${CID}/adGroups/41`],
      ["ad_group_criterion", "create", `customers/${CID}/adGroups/42`],
    ]);
    expect(JSON.stringify(calls[0].args)).not.toContain("target_all");
    expect(afterUpdates("adGroups", "41", AD_GROUPS["41"].restrictions)).toEqual([
      { targeting_dimension: PLACEMENT, bid_only: true },
      { targeting_dimension: AUDIENCE, bid_only: false },
    ]);
    expect(body.results).toMatchObject({
      all_match: true,
      ad_groups: [
        { before: "NOT_SET", after: "TARGETING", other_restrictions_unchanged: true },
        { before: "OBSERVATION", after: "TARGETING" },
      ],
    });
    expect(body.results.results).toHaveLength(2);
    expect(recorder.callsTo("adGroupLabels.create").flatMap((c) => c.args[0])).toHaveLength(2);
    expect(recorder.callsTo("adGroupCriterionLabels.create").flatMap((c) => c.args[0])).toHaveLength(2);
  });

  it("only attaches when the ad group, or its campaign, is already on Targeting", async () => {
    const body = await ok(AG_TOOL, target(["43", "45"]));
    expect(recorder.callsTo("mutateResources")).toEqual([]);
    expect(recorder.callsTo("adGroups.update")).toEqual([]);
    expect(recorder.callsTo("adGroupCriteria.create")[0].args[0]).toHaveLength(2);
    expect(recorder.callsTo("adGroupLabels.create")).toEqual([]);
    expect(body.results.all_match).toBe(true);
  });

  it("dry run shows which ad groups change and writes nothing", async () => {
    const body = await ok(AG_TOOL, target(["41", "43", "45"], {}));
    expect(body.ad_groups.map((g: any) => [g.id, g.new_mode, g.will_change_setting])).toEqual([
      ["41", "TARGETING", true],
      ["43", "TARGETING", false],
      ["45", "NOT_SET", false],
    ]);
    expect(recorder.writes()).toEqual([]);
  });
});

describe(`${AG_TOOL} OBSERVATION`, () => {
  const attach = (ids: string[], extra: Record<string, unknown> = { confirm: true }) => ({ ad_group_ids: ids, user_list_id: "81", ...extra });

  it("sets bid_only: true on an ad group with no AUDIENCE entry in the same atomic mutate as the attach, setting first", async () => {
    const body = await ok(AG_TOOL, attach(["41", "42"]));
    expect(recorder.callsTo("adGroupCriteria.create")).toEqual([]);
    const calls = recorder.callsTo("mutateResources");
    expect(calls).toHaveLength(1);
    expect(calls[0].args[1]).toMatchObject({ partial_failure: false });
    expect(calls[0].args[0].map((o: any) => [o.entity, o.operation, o.resource.resource_name ?? o.resource.ad_group])).toEqual([
      ["ad_group", "update", `customers/${CID}/adGroups/41`],
      ["ad_group_criterion", "create", `customers/${CID}/adGroups/41`],
      ["ad_group_criterion", "create", `customers/${CID}/adGroups/42`],
    ]);
    expect(afterUpdates("adGroups", "41", AD_GROUPS["41"].restrictions)).toEqual([
      { targeting_dimension: PLACEMENT, bid_only: true },
      { targeting_dimension: AUDIENCE, bid_only: true },
    ]);
    // Read back, and only the ad group whose setting changed gets the ad group label.
    expect(body.results.all_match).toBe(true);
    expect(body.results.ad_groups).toMatchObject([
      { id: "41", name: "Unset", before: "NOT_SET", after: "OBSERVATION", effective_mode: "OBSERVATION", other_restrictions_unchanged: true },
      { id: "42", name: "Observed AG", before: "OBSERVATION", after: "OBSERVATION" },
    ]);
    expect(recorder.callsTo("adGroupLabels.create").flatMap((c) => c.args[0]).map((o: any) => o.ad_group)).toEqual([`customers/${CID}/adGroups/41`]);
    expect(recorder.callsTo("adGroupCriterionLabels.create").flatMap((c) => c.args[0])).toHaveLength(2);
  });

  it("only attaches when the ad group, or its campaign, is already in Observation", async () => {
    const body = await ok(AG_TOOL, attach(["42", "44"]));
    expect(recorder.callsTo("mutateResources")).toEqual([]);
    expect(recorder.callsTo("adGroups.update")).toEqual([]);
    expect(recorder.callsTo("adGroupCriteria.create")[0].args[0]).toHaveLength(2);
    expect(body.results.all_match).toBe(true);
  });

  it.each([
    ["43", /Targeted AG.*TARGETING/],
    ["45", /Campaign targets.*in campaign \S*Targeted\S* .*TARGETING/],
  ])("refuses ad group %s, which is explicitly on Targeting, and previews the refusal", async (id, match) => {
    // 42 is fine on its own: one bad ad group refuses the whole call.
    await refused(AG_TOOL, attach(["42", id]), match);
    const preview = await ok(AG_TOOL, attach(["42", id], {}));
    expect(preview.would_refuse).toMatch(match);
  });

  it("refuses an unset ad group whose existing audiences restrict it now: Observation would widen its delivery", async () => {
    adGroupAudiences = [{ ad_group: { id: 41 }, ad_group_criterion: { criterion_id: 7 } }];
    await refused(AG_TOOL, attach(["41"]), /Unset.*1 audience.*already/);
    const q = recorder.queries().find((x) => /FROM ad_group_criterion/.test(x))!;
    expect(q).toMatch(/negative = FALSE/);
    expect(q).toMatch(/USER_INTEREST/);
  });

  it("dry run shows the setting change and writes nothing", async () => {
    const body = await ok(AG_TOOL, attach(["41"], {}));
    expect(body.ad_groups).toEqual([
      {
        id: "41",
        name: "Unset",
        campaign: { id: "33", name: "No entry" },
        current_mode: "NOT_SET",
        campaign_mode: "NOT_SET",
        new_mode: "OBSERVATION",
        will_change_setting: true,
        other_restrictions_kept: [{ targeting_dimension: "PLACEMENT", bid_only: true }],
      },
    ]);
    expect(recorder.writes()).toEqual([]);
  });

  it("refuses an unknown ad group, a malformed id and an empty list", async () => {
    await refused(AG_TOOL, attach(["41", "99"]), /not found.*99/);
    await refused(AG_TOOL, attach(["41 OR 1=1"]), /numeric id/);
    await refused(AG_TOOL, attach([]), /ad_group_ids/);
  });

  it("a failed read-back still reports the write that landed", async () => {
    let reads = 0;
    recorder.queryAnswers.unshift({
      pattern: /FROM ad_group\s/,
      rows: () => {
        if (++reads > 1) throw new Error("read lost");
        return [{ ad_group: { id: 41, name: "Unset" }, campaign: { id: 33, name: "No entry" } }];
      },
    });
    const body = await ok(AG_TOOL, attach(["41"]));
    expect(body.results).toMatchObject({ all_match: false, read_back_error: expect.stringMatching(/read lost/) });
  });
});
