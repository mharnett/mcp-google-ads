/**
 * Experiment lifecycle calls (schedule / end / promote / remove) must send the
 * request shape the Google Ads API expects. EndExperimentRequest names its
 * field `experiment`, while Schedule and Promote use `resource_name`. Sending
 * `{ resource_name }` to EndExperiment leaves `experiment` empty and Google
 * answers "'' part of the resource name is invalid (BAD_RESOURCE_ID)" (seen
 * live 2026-12-17 halting a running experiment).
 *
 * Drives the REAL GoogleAdsManager methods against a fake customer that records
 * each request, then checks every key against the library's own proto fields
 * so a future rename in google-ads-api fails here, not in production.
 */

import { describe, expect, it } from "vitest";
import { services } from "google-ads-api";

import { GoogleAdsManager } from "./index.js";

const CID = "1234567890";
const EXP = "9876543210";
const EXP_RN = `customers/${CID}/experiments/${EXP}`;

function makeFake() {
  const calls: Array<{ method: string; request: any }> = [];
  const record = (method: string) => async (request: any) => {
    calls.push({ method, request });
    return {};
  };
  const customer: any = {
    experiments: {
      scheduleExperiment: record("scheduleExperiment"),
      endExperiment: record("endExperiment"),
      promoteExperiment: record("promoteExperiment"),
      remove: record("remove"),
    },
  };
  return { customer, calls };
}

function makeManager(customer: any): GoogleAdsManager {
  const mgr = Object.create(GoogleAdsManager.prototype) as GoogleAdsManager;
  (mgr as any).config = { defaults: {} };
  (mgr as any).getCustomer = () => customer;
  return mgr;
}

function protoFields(name: string): string[] {
  const C = (services as any)[name];
  return Object.keys(C.prototype).filter((k) => k !== "toJSON");
}

describe("experiment lifecycle request shapes", () => {
  it("endExperiment sends { experiment: <resource name> }", async () => {
    const { customer, calls } = makeFake();
    await makeManager(customer).endExperiment("123-456-7890", EXP);
    expect(calls).toEqual([{ method: "endExperiment", request: { experiment: EXP_RN } }]);
  });

  it("scheduleExperiment sends { resource_name: <resource name> }", async () => {
    const { customer, calls } = makeFake();
    await makeManager(customer).scheduleExperiment(CID, EXP);
    expect(calls).toEqual([{ method: "scheduleExperiment", request: { resource_name: EXP_RN } }]);
  });

  it.each([true, false])("promoteExperiment sends { resource_name, validate_only: %s }", async (validateOnly) => {
    const { customer, calls } = makeFake();
    await makeManager(customer).promoteExperiment(CID, EXP, validateOnly);
    expect(calls).toEqual([
      { method: "promoteExperiment", request: { resource_name: EXP_RN, validate_only: validateOnly } },
    ]);
  });

  it("removeExperiment removes by resource name", async () => {
    const { customer, calls } = makeFake();
    await makeManager(customer).removeExperiment(CID, EXP);
    expect(calls).toEqual([{ method: "remove", request: [EXP_RN] }]);
  });

  it.each([
    ["endExperiment", "EndExperimentRequest", (m: GoogleAdsManager) => m.endExperiment(CID, EXP)],
    ["scheduleExperiment", "ScheduleExperimentRequest", (m: GoogleAdsManager) => m.scheduleExperiment(CID, EXP)],
    ["promoteExperiment", "PromoteExperimentRequest", (m: GoogleAdsManager) => m.promoteExperiment(CID, EXP, true)],
  ])("%s only sends fields that %s defines", async (_method, protoName, run) => {
    const { customer, calls } = makeFake();
    await run(makeManager(customer));
    const fields = protoFields(protoName);
    expect(fields.length).toBeGreaterThan(0);
    for (const key of Object.keys(calls[0].request)) {
      expect(fields, `${protoName} has no field "${key}"`).toContain(key);
    }
  });
});
