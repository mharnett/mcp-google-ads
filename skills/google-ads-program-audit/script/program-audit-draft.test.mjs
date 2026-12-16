// Tests for program-audit-draft.gs, the two-check read-only Google Ads Script.
//
// 1. Static scan: the script must contain no call that could change the
//    account or send data anywhere. A fixture with one mutating call per line
//    proves every denylist pattern catches what it claims to.
// 2. Behaviour: the script runs inside node:vm against a fake AdsApp and
//    Logger. The vm context has no require, process, fetch or network, and the
//    fake AdsApp throws on any member other than search and currentAccount, so
//    nothing here can reach a real account.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(HERE, "program-audit-draft.gs");
const FIXTURE_PATH = join(HERE, "fixtures", "mutating-sample.gs");

// Each entry: a name for the failure message and the pattern it bans.
export const DENYLIST = [
  // The card's Check 2 grep, kept verbatim so this test is never weaker.
  ["card Check 2 grep", /\.(set[A-Z][A-Za-z]*|pause|enable|remove|apply|mutate|mutateAll)\(|AdsApp\.new|\.build\(/],
  ["entity setter", /\.set[A-Z]\w*\s*\(/],
  ["pause/enable/remove/apply", /\.(pause|enable|remove|apply)\s*\(/],
  ["builder", /\.new[A-Z]\w*\s*\(|\.build\s*\(/],
  ["mutate", /\bmutate\w*\s*\(|MutateOperation/i],
  ["add/create/apply/remove/exclude helper", /\.(add|create|apply|remove|exclude|update|upload)[A-Z]\w*\s*\(/],
  ["bulk upload", /bulkUploads/],
  ["outbound or file service", /\b(UrlFetchApp|MailApp|GmailApp|SpreadsheetApp|DriveApp|DocumentApp|CalendarApp|BigQuery|PropertiesService)\b/],
  ["dynamic code", /\beval\s*\(|\bFunction\s*\(/],
  ["bracket call", /\[\s*['"`]\w+['"`]\s*\]\s*\(/],
];

/** Lines (1-based) of `text` that match any denylist pattern, with the rule names. */
export function scanForWrites(text) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comment line
    const rules = DENYLIST.filter(([, re]) => re.test(line)).map(([name]) => name);
    if (rules.length) hits.push({ line: i + 1, text: line.trim(), rules });
  });
  return hits;
}

function codeLines(text) {
  return text
    .split("\n")
    .map((line, i) => ({ line: i + 1, text: line }))
    .filter(({ text: t }) => t.trim() && !/^\s*(\/\/|\*|\/\*)/.test(t));
}

describe("read-only static scan", () => {
  it("flags every mutating line in the fixture (the scan can go red)", () => {
    const fixture = readFileSync(FIXTURE_PATH, "utf8");
    const hitLines = new Set(scanForWrites(fixture).map((h) => h.line));
    const missed = codeLines(fixture).filter(({ line }) => !hitLines.has(line));
    expect(codeLines(fixture).length).toBeGreaterThan(20);
    expect(missed).toEqual([]);
  });

  it("finds no mutating call in program-audit-draft.gs", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    expect(scanForWrites(script)).toEqual([]);
  });

  it("uses only AdsApp.search and AdsApp.currentAccount", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    const members = new Set([...script.matchAll(/\bAdsApp\.(\w+)/g)].map((m) => m[1]));
    expect([...members].sort()).toEqual(["currentAccount", "search"]);
  });

  it("references no Apps Script service other than AdsApp (no extra OAuth scope)", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    const services = new Set([...script.matchAll(/\b([A-Z]\w*App|AdsManagerApp|Utilities|BigQuery|\w+Service)\b/g)].map((m) => m[1]));
    expect([...services]).toEqual(["AdsApp"]);
  });

  it("compiles as plain JavaScript", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    expect(() => new vm.Script(script, { filename: "program-audit-draft.gs" })).not.toThrow();
  });
});

// ---------------------------------------------------------------- behaviour

/**
 * Run the script's main() against canned rows.
 * `tables` maps a FROM resource name to an array of rows or an Error to throw.
 */
function runWith(tables) {
  const queries = [];
  const logs = [];
  const iterator = (rows) => {
    let i = 0;
    return { hasNext: () => i < rows.length, next: () => rows[i++] };
  };
  const account = {
    getName: () => "Test Account",
    getCustomerId: () => "123-456-7890",
  };
  const ALLOWED = {
    search(query) {
      queries.push(query);
      const from = /\bFROM\s+(\w+)/i.exec(query)[1];
      const t = tables[from] ?? [];
      if (t instanceof Error) throw t;
      return iterator(t);
    },
    currentAccount: () => account,
  };
  const AdsApp = new Proxy(ALLOWED, {
    get(target, prop) {
      if (!(prop in target)) throw new Error(`fake AdsApp: ${String(prop)} is not allowed`);
      return target[prop];
    },
  });
  const Logger = { log: (msg) => logs.push(String(msg)) };
  const context = vm.createContext({ AdsApp, Logger });
  new vm.Script(readFileSync(SCRIPT_PATH, "utf8")).runInContext(context);
  context.main();
  return { queries, logs, out: logs.join("\n") };
}

const conv = (id, name, category, countingType = "ONE_PER_CLICK") => ({
  conversionAction: { id: String(id), name, category, countingType },
});
const goal = (id, name, channel, category) => ({
  campaign: { id: String(id), name, advertisingChannelType: channel },
  campaignConversionGoal: { category, origin: "WEBSITE" },
});
const sub = (type) => ({
  recommendationSubscription: {
    type,
    status: "ENABLED",
    resourceName: `customers/1234567890/recommendationSubscriptions/${type}`,
  },
});
const change = (clientType, resourceType) => ({
  changeEvent: {
    changeDateTime: "2026-12-01 10:00:00",
    clientType,
    changeResourceType: resourceType,
    resourceChangeOperation: "UPDATE",
  },
});

function verdictOf(out, check) {
  const m = new RegExp(`^CHECK ${check.replace(".", "\\.")} .*\\| VERDICT: (.+)$`, "m").exec(out);
  return m && m[1];
}

const CLEAN = {
  customer: [],
  conversion_action: [conv(11, "Demo Request", "SUBMIT_LEAD_FORM")],
  campaign_conversion_goal: [goal(21, "NB Search", "SEARCH", "SUBMIT_LEAD_FORM")],
  recommendation_subscription: [],
  change_event: [],
};

describe("behaviour against a fake account", () => {
  it("prints one block per check with a verdict of OK, Flag or Can't tell", () => {
    const { out } = runWith(CLEAN);
    const verdicts = [...out.matchAll(/^CHECK (\d\.\d) .* \| VERDICT: (.+)$/gm)].map((m) => [m[1], m[2]]);
    expect(verdicts.map((v) => v[0])).toEqual(["2.1", "2.4"]);
    for (const [, v] of verdicts) expect(["OK", "Flag", "Can't tell"]).toContain(v);
    expect(out).toMatch(/Test Account \(id 123-456-7890\)/);
    expect(out).toMatch(/read-only/i);
  });

  it("returns OK on a clean account", () => {
    const { out } = runWith(CLEAN);
    expect(verdictOf(out, "2.1")).toBe("OK");
    expect(verdictOf(out, "2.4")).toBe("OK");
  });

  it("flags a Primary micro action even when no broad-reach campaign bids on it", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(12, "Whitepaper Download", "DOWNLOAD")],
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(out).toMatch(/^ {2}Flag: .*Whitepaper Download \(id 12\)/m);
  });

  it("flags a Performance Max campaign that bids on a micro goal and names it", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign_conversion_goal: [goal(22, "PMax - All", "PERFORMANCE_MAX", "DOWNLOAD")],
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(out).toMatch(/^ {2}Flag: .*PMax - All \(id 22\)/m);
  });

  it("does not flag a Search campaign that bids on a micro goal", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign_conversion_goal: [goal(23, "Brand Search", "SEARCH", "PAGE_VIEW")],
    });
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("flags a lead action that counts every conversion per click", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: [conv(13, "Contact Form", "SUBMIT_LEAD_FORM", "MANY_PER_CLICK")],
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(out).toMatch(/^ {2}Flag: .*Contact Form \(id 13\)/m);
  });

  it("does not flag a purchase action counting every conversion", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: [conv(14, "Purchase", "PURCHASE", "MANY_PER_CLICK")],
    });
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("flags an account with nothing Primary", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: [] });
    expect(verdictOf(out, "2.1")).toBe("Flag");
  });

  it("lists DEFAULT-category Primary actions for a by-hand name read", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: [conv(15, "Ebook Lead", "DEFAULT")] });
    expect(out).toContain("Ebook Lead (id 15)");
  });

  it("flags an enabled auto-apply subscription for keywords or budgets", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [sub("USE_BROAD_MATCH_KEYWORD")] });
    expect(verdictOf(out, "2.4")).toBe("Flag");
    expect(out).toMatch(/^ {2}Flag: .*USE_BROAD_MATCH_KEYWORD/m);
  });

  it("lists but does not flag an enabled subscription that changes no targeting, bid or budget", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [sub("RESPONSIVE_SEARCH_AD_ASSET")] });
    expect(verdictOf(out, "2.4")).toBe("OK");
    expect(out).toMatch(/Evidence: .*RESPONSIVE_SEARCH_AD_ASSET/);
  });

  it("flags recommendation-applied changes in the last 30 days", () => {
    const { out } = runWith({
      ...CLEAN,
      change_event: [
        change("GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", "AD_GROUP_CRITERION"),
        change("GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", "AD_GROUP_CRITERION"),
      ],
    });
    expect(verdictOf(out, "2.4")).toBe("Flag");
    expect(out).toMatch(/GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION.*AD_GROUP_CRITERION.*2/);
  });

  it("reads the subscription type from resource_name when type is UNKNOWN", () => {
    const row = sub("CAMPAIGN_BUDGET");
    row.recommendationSubscription.type = "UNKNOWN";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row] });
    expect(out).toContain("CAMPAIGN_BUDGET");
    expect(verdictOf(out, "2.4")).toBe("Flag");
  });

  it("writes Can't tell with a UI pointer when a read fails, and still runs the other check", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: new Error("Unrecognized field") });
    expect(verdictOf(out, "2.4")).toBe("Can't tell");
    expect(out).toMatch(/Unrecognized field/);
    expect(out).toMatch(/Recommendations.*Auto-apply/);
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("bounds the change_event read by both dates and a LIMIT", () => {
    const { queries } = runWith(CLEAN);
    const q = queries.find((x) => /FROM\s+change_event/.test(x));
    expect(q).toMatch(/change_event\.change_date_time >= '\d{4}-\d{2}-\d{2}'/);
    expect(q).toMatch(/change_event\.change_date_time <= '\d{4}-\d{2}-\d{2}'/);
    expect(q).toMatch(/LIMIT \d+/);
  });

  it("never prints a bare id", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: [conv(12, "Whitepaper Download", "DOWNLOAD", "MANY_PER_CLICK")],
      campaign_conversion_goal: [goal(22, "PMax - All", "PERFORMANCE_MAX", "DOWNLOAD")],
    });
    const ids = [...out.matchAll(/\bid\b[^)]*/g)].map((m) => m.index);
    for (const i of ids) expect(out.slice(i - 1, i)).toBe("(");
  });
});
