/**
 * google_ads_list_experiments must list every experiment type (issue #172).
 *
 * It used to filter on `experiment.type = 'SEARCH_CUSTOM'`, which its
 * description didn't mention. On an account with 22 experiments (16
 * SEARCH_CUSTOM, all REMOVED; 4 AD_VARIATION, 2 of them HALTED; 2 of another
 * type) `status_filter: "ALL"` returned [], and agents reported "no
 * experiments, any status". REMOVED experiments also had no way to be listed.
 *
 * Drives the real CallTool dispatch against the recording fake client from
 * tests/helpers/recordingGoogleAds.ts; nothing reaches Google Ads.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

let client: Client;

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("network is disabled in this test");
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "list-experiments-call-site-test", version: "0.0.0" }, { capabilities: {} });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  recorder.reset();
});

async function call(args: Record<string, unknown>): Promise<string> {
  const result: any = await client.callTool({
    name: "google_ads_list_experiments",
    arguments: { customer_id: FAKE_CUSTOMER_ID, ...args },
  });
  return result.content[0].text as string;
}

function experimentQuery(): string {
  const q = recorder.queries().find((g) => /FROM\s+experiment\b/.test(g));
  expect(q, "an experiment query was sent").toBeDefined();
  return q!;
}

describe("google_ads_list_experiments query", () => {
  it.each([{}, { status_filter: "ALL" }])("%j: no type filter, REMOVED excluded", async (args) => {
    await call(args);
    const q = experimentQuery();
    expect(q).not.toMatch(/experiment\.type\s*=/);
    expect(q).toMatch(/experiment\.status != 'REMOVED'/);
  });

  it("include_removed: true sends no status clause at all", async () => {
    await call({ include_removed: true });
    const q = experimentQuery();
    expect(q).not.toMatch(/\bWHERE\b/);
  });

  it("a named status ignores include_removed and filters on that status only", async () => {
    await call({ status_filter: "HALTED", include_removed: true });
    const q = experimentQuery();
    expect(q).toMatch(/experiment\.status = 'HALTED'/);
    expect(q).not.toMatch(/REMOVED/);
  });

  it.each(["INITIATED", "REMOVED"])("status_filter %s is accepted", async (status) => {
    await call({ status_filter: status });
    expect(experimentQuery()).toMatch(new RegExp(`experiment\\.status = '${status}'`));
  });
});

describe("google_ads_list_experiments result shape", () => {
  it("returns type and status as enum names, plus every listed field", async () => {
    recorder.answerQuery(/FROM\s+experiment\b/, [
      {
        experiment: {
          resource_name: `customers/${FAKE_CUSTOMER_ID}/experiments/111`,
          experiment_id: 111,
          name: "Halted ad variation",
          description: "",
          status: 4,
          type: 3,
          start_date: "2022-10-19",
          end_date: "2022-11-18",
          suffix: "",
        },
      },
    ]);

    const out = JSON.parse(await call({}));

    expect(out.customer_id).toBe(FAKE_CUSTOMER_ID);
    expect(out.experiments).toHaveLength(1);
    expect(out.experiments[0]).toEqual({
      experiment_id: "111",
      resource_name: `customers/${FAKE_CUSTOMER_ID}/experiments/111`,
      name: "Halted ad variation",
      description: "",
      type: "AD_VARIATION",
      status: "HALTED",
      start_date: "2022-10-19",
      end_date: "2022-11-18",
      suffix: "",
    });
  });
});

describe("google_ads_list_experiments schema", () => {
  it("lists include_removed, INITIATED and REMOVED, and the description names every type", async () => {
    const { tools } = await client.listTools();
    const tool: any = tools.find((t) => t.name === "google_ads_list_experiments");
    expect(tool.inputSchema.properties.include_removed.type).toBe("boolean");
    expect(tool.inputSchema.properties.status_filter.enum).toEqual(
      expect.arrayContaining(["ALL", "INITIATED", "REMOVED"]),
    );
    expect(tool.description).toMatch(/every experiment type/i);
  });
});
