// Tests for program-audit.gs, the read-only Google Ads Script version of the
// google-ads-program-audit skill.
//
// 1. Static scan: the script must contain no call that could change the
//    account or send data anywhere. A fixture with one mutating call per line
//    proves every denylist pattern catches what it claims to.
// 2. Behaviour: the script runs inside node:vm against a fake AdsApp and
//    Logger. The vm context has no require, process, fetch or network, and the
//    fake AdsApp throws on any member other than search and currentAccount, so
//    nothing here can reach a real account.
// 3. Query shape: every GAQL query the script issues is checked against the
//    Google Ads API field and enum definitions shipped in google-ads-node, so a
//    misspelled field fails here instead of in a prospect's Preview.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..", "..");
const SCRIPT_PATH = join(HERE, "program-audit.gs");
const FIXTURE_PATH = join(HERE, "fixtures", "mutating-sample.gs");
const SKILL_PATH = join(HERE, "..", "SKILL.md");
const PROTOS_PATH = join(REPO_ROOT, "node_modules", "google-ads-node", "build", "protos", "protos.json");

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

  it("finds no mutating call in program-audit.gs", () => {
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
    expect(() => new vm.Script(script, { filename: "program-audit.gs" })).not.toThrow();
  });
});

describe("header comment", () => {
  const header = () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    return script.slice(0, script.indexOf("*/"));
  };

  it("says to run it in Preview only", () => {
    expect(header()).toMatch(/Preview only/);
  });

  it('says to name the script "Program Audit (read-only)" before Authorize', () => {
    expect(header()).toMatch(/"Program Audit \(read-only\)"[\s\S]*Authorize/);
  });

  it("says Google's consent asks for full access because every Ads script gets that scope", () => {
    const h = header();
    expect(h).toMatch(/See, edit, create, and delete your Google Ads accounts and data/);
    expect(h).toMatch(/every Google Ads script/i);
  });
});

describe("docs point to the Script", () => {
  const readme = () => readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const skill = () => readFileSync(SKILL_PATH, "utf8");

  it("SKILL.md links script/program-audit.gs and says Preview, not Run", () => {
    expect(skill()).toMatch(/\]\(script\/program-audit\.gs\)/);
    expect(skill()).toMatch(/Preview, not Run/);
  });

  it("SKILL.md quotes the consent wording and names the script before Authorize", () => {
    expect(skill()).toMatch(/See, edit, create, and delete your Google Ads accounts and data/);
    expect(skill()).toMatch(/"Program Audit \(read-only\)" before you press Authorize/);
  });

  it("SKILL.md says how to read a pasted Script log", () => {
    expect(skill()).toMatch(/\*\*Reading a pasted Script log\.\*\*/);
  });

  it("README links the Script from the program-audit entry", () => {
    const line = readme().split("\n").find((l) => l.includes("[google-ads-program-audit]"));
    expect(line).toMatch(/\(skills\/google-ads-program-audit\/script\/program-audit\.gs\)/);
  });
});

// ---------------------------------------------------------------- fake account

const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

/**
 * A table value is rows, an Error to throw, or a function of the query that
 * returns either. `when` dispatches on a pattern in the query.
 */
const when = (...pairs) => (query) => {
  for (const [re, rows] of pairs) if (re.test(query)) return typeof rows === "function" ? rows(query) : rows;
  return [];
};

/** The script loaded into a fresh vm context (main() not run), for calling its helpers. */
function loadScript(globals = {}) {
  const context = vm.createContext({ ...globals });
  new vm.Script(readFileSync(SCRIPT_PATH, "utf8")).runInContext(context);
  return context;
}

/**
 * Join wrapped Logs lines back into the lines the script meant to print. A
 * continuation is indented exactly 4 deeper than the line it continues; a
 * SUMMARY sub-line ("- ", "Do: ", "If it works: ") 4 deeper than its heading
 * is a new line, not a continuation.
 */
function unwrap(lines) {
  const out = [];
  let base = -1;
  for (const line of lines) {
    const indent = /^ */.exec(line)[0].length;
    const rest = line.slice(indent);
    if (out.length && rest && base >= 0 && indent === base + 4 && !/^(- |Do: |If it works: )/.test(rest)) {
      // A URL broken at ? or & rejoins with no space.
      out[out.length - 1] += (/^[?&]\S/.test(rest) ? "" : " ") + rest;
    } else {
      out.push(line);
      base = rest ? indent : -1;
    }
  }
  return out;
}

/**
 * Run the script's main() against canned rows. `tables` maps a FROM resource to a table value.
 * `out` is the run with wrapped lines joined back; `raw` is exactly what Logger got.
 * `{ wrap: false }` swaps the script's wrapLine for a no-op, to see the unwrapped lines.
 */
function runWith(tables, { wrap = true } = {}) {
  const queries = [];
  const logs = [];
  const iterator = (rows) => {
    let i = 0;
    return { hasNext: () => i < rows.length, next: () => rows[i++] };
  };
  const account = {
    getName: () => "Test Account",
    getCustomerId: () => "123-456-7890",
    getCurrencyCode: () => "USD",
  };
  const ALLOWED = {
    search(query) {
      queries.push(query);
      const from = /\bFROM\s+(\w+)/i.exec(query)[1];
      let t = tables[from] ?? [];
      if (typeof t === "function") t = t(query);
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
  if (!wrap) context.wrapLine = (line) => [line];
  context.main();
  return { queries, logs, raw: logs.join("\n"), out: unwrap(logs).join("\n") };
}

/** The lines of one CHECK block, header included. */
function block(out, check) {
  const lines = out.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`CHECK ${check} `));
  if (start < 0) return "";
  let end = start + 1;
  while (end < lines.length && lines[end] !== "") end++;
  return lines.slice(start, end).join("\n");
}

function verdictOf(out, check) {
  const m = /\| VERDICT: (.+)$/m.exec(block(out, check));
  return m && m[1];
}

const conv = (id, name, category, countingType = "ONE_PER_CLICK", origin = "WEBSITE", primary = true) => ({
  conversionAction: { id: String(id), name, category, countingType, origin, primaryForGoal: primary },
});
const cgoal = (category, origin, biddable) => ({ customerConversionGoal: { category, origin, biddable } });
const goalConfig = (cid, level, customGoalId) => ({
  conversionGoalCampaignConfig: {
    campaign: `customers/1234567890/campaigns/${cid}`,
    goalConfigLevel: level,
    ...(customGoalId ? { customConversionGoal: `customers/1234567890/customConversionGoals/${customGoalId}` } : {}),
  },
});
const customGoal = (id, name, actionIds) => ({
  customConversionGoal: { id: String(id), name, conversionActions: actionIds.map((a) => `customers/1234567890/conversionActions/${a}`) },
});
const ENABLED_CAMPAIGNS = /advertising_channel_type FROM campaign WHERE campaign\.status = 'ENABLED'$/;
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
const imported = (id, name, type = "UPLOAD_CLICKS", owner = "customers/1234567890", primary = false) => ({
  conversionAction: { id: String(id), name, type, primaryForGoal: primary, ownerCustomer: owner },
});
const weekly = (id, name, week, n) => ({
  segments: {
    conversionAction: `customers/1234567890/conversionActions/${id}`,
    conversionActionName: name,
    week,
  },
  metrics: { allConversions: n },
});
/** Per-action totals for the window, the shape of the 2.2 conversions read. */
const total = (id, name, conversions, allConversions = conversions) => ({
  segments: { conversionAction: `customers/1234567890/conversionActions/${id}`, conversionActionName: name },
  metrics: { conversions, allConversions },
});
const totalsOf = (weeklyRows) => {
  const sums = {};
  for (const r of weeklyRows) {
    const id = r.segments.conversionAction.split("/").pop();
    sums[id] = sums[id] || { name: r.segments.conversionActionName, n: 0 };
    sums[id].n += r.metrics.allConversions;
  }
  return Object.entries(sums).map(([id, v]) => total(id, v.name, v.n));
};
const TOTALS = /metrics\.conversions, metrics\.all_conversions FROM customer/;
const upload = (id, name, status, ok, total, extra = {}) => ({
  offlineConversionUploadConversionActionSummary: {
    conversionActionId: String(id),
    conversionActionName: name,
    client: "GOOGLE_ADS_API",
    status,
    successfulEventCount: String(ok),
    totalEventCount: String(total),
    pendingEventCount: "0",
    lastUploadDateTime: `${iso(2)} 09:00:00`,
    alerts: [],
    ...extra,
  },
});
const kw = (cid, cname, bidding, matchType, cost, conversions = 0) => ({
  campaign: { id: String(cid), name: cname, biddingStrategyType: bidding },
  adGroupCriterion: { keyword: { matchType } },
  metrics: { costMicros: String(cost * 1e6), conversions },
});
const camp = (id, name, extra = {}) => ({ campaign: { id: String(id), name, ...extra } });
const term = (text, cid, cname, cost, conversions = 0) => ({
  searchTermView: { searchTerm: text },
  campaign: { id: String(cid), name: cname },
  metrics: { costMicros: String(cost * 1e6), conversions },
});
const net = (cid, cname, network, cost, conversions) => ({
  campaign: { id: String(cid), name: cname },
  segments: { adNetworkType: network },
  metrics: { costMicros: String(cost * 1e6), conversions },
});
const page = (url, clicks, cost, conversions) => ({
  landingPageView: { unexpandedFinalUrl: url },
  metrics: { clicks: String(clicks), costMicros: String(cost * 1e6), conversions },
});
const expanded = (url, clicks, cost, conversions) => ({
  expandedLandingPageView: { expandedFinalUrl: url },
  metrics: { clicks: String(clicks), costMicros: String(cost * 1e6), conversions },
});
const budgetRow = (id, name, { reasons = [], budget = 100, cost = 9000, conversions = 90, lostBudget = 0, lostRank = 0.2 } = {}) => ({
  campaign: { id: String(id), name, primaryStatusReasons: reasons, biddingStrategyType: "MAXIMIZE_CONVERSIONS" },
  campaignBudget: { amountMicros: String(budget * 1e6) },
  metrics: {
    costMicros: String(cost * 1e6),
    conversions,
    searchBudgetLostImpressionShare: lostBudget,
    searchRankLostImpressionShare: lostRank,
  },
});
const quality = (agId, agName, cid, cname, impressions, ctr, lp = "AVERAGE", rel = "AVERAGE") => ({
  adGroup: { id: String(agId), name: agName },
  campaign: { id: String(cid), name: cname },
  adGroupCriterion: {
    qualityInfo: { searchPredictedCtr: ctr, creativeQualityScore: rel, postClickQualityScore: lp },
  },
  metrics: { impressions: String(impressions) },
});

// A healthy account: every check that reads data should come back OK.
const CLEAN = {
  conversion_action: when(
    [/type IN/, [imported(31, "SQL Import")]],
    [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM")]],
  ),
  campaign_conversion_goal: [goal(21, "NB Search", "SEARCH", "SUBMIT_LEAD_FORM")],
  customer_conversion_goal: ["SUBMIT_LEAD_FORM", "DOWNLOAD", "PURCHASE", "DEFAULT", "QUALIFIED_LEAD"].map((c) => cgoal(c, "WEBSITE", true)),
  conversion_goal_campaign_config: [],
  custom_conversion_goal: [],
  customer: when(
    [/segments\.week/, [weekly(31, "SQL Import", iso(8), 4), weekly(31, "SQL Import", iso(50), 6)]],
    [TOTALS, [total(31, "SQL Import", 10)]],
    [/auto_tagging_enabled/, [{ customer: { autoTaggingEnabled: true } }]],
    [/tracking_url_template/, [{ customer: {} }]],
    [/metrics\.cost_micros/, [{ metrics: { costMicros: String(2000e6) } }]],
  ),
  offline_conversion_upload_conversion_action_summary: when(
    [/daily_summaries/, []],
    [/.*/, [upload(31, "SQL Import", "EXCELLENT", 98, 100)]],
  ),
  recommendation_subscription: [],
  change_event: [],
  keyword_view: when(
    [/quality_info/, [quality(41, "Demo Terms", 21, "NB Search", 1000, "ABOVE_AVERAGE")]],
    [/.*/, [kw(21, "NB Search", "MAXIMIZE_CONVERSIONS", "EXACT", 900, 20), kw(21, "NB Search", "MAXIMIZE_CONVERSIONS", "BROAD", 100, 2)]],
  ),
  campaign: when(
    [ENABLED_CAMPAIGNS, [camp(21, "NB Search", { advertisingChannelType: "SEARCH" })]],
    [/^SELECT campaign\.id, metrics\.cost_micros/, [{ campaign: { id: "21" }, metrics: { costMicros: String(1500e6) } }]],
    [/PERFORMANCE_MAX/, [camp(51, "PMax - All", { biddingStrategyType: "MAXIMIZE_CONVERSIONS" })].map((r) => ({ ...r, metrics: { costMicros: String(500e6), conversions: 4 } }))],
    [/advertising_channel_type = 'SEARCH'$/, [camp(21, "NB Search")]],
    [/tracking_url_template/, [camp(21, "NB Search", {})]],
    [/primary_status_reasons/, [budgetRow(21, "NB Search")]],
  ),
  campaign_criterion: [{ campaign: { id: "21" }, campaignCriterion: { criterionId: "1" } }],
  ad_group_criterion: [],
  campaign_shared_set: [],
  search_term_view: [term("endpoint security software", 21, "NB Search", 50, 2)],
  landing_page_view: [page("https://example.com/demo", 500, 900, 20), page("https://example.com/pricing", 100, 100, 2)],
  expanded_landing_page_view: [expanded("https://example.com/demo?gclid=x", 500, 900, 20)],
  geographic_view: [],
  geo_target_constant: [],
};

const SKILL_CHECKS = () =>
  [...readFileSync(SKILL_PATH, "utf8").matchAll(/^### (\d\.\d+) /gm)].map((m) => m[1]);

// ---------------------------------------------------------------- behaviour: whole run

describe("behaviour against a fake account", () => {
  it("prints one CHECK block for every check in SKILL.md, in order", () => {
    const { out } = runWith(CLEAN);
    const printed = [...out.matchAll(/^CHECK (\d\.\d+) .* \| VERDICT: (.+)$/gm)].map((m) => m[1]);
    expect(SKILL_CHECKS().length).toBe(13);
    expect(printed).toEqual(SKILL_CHECKS());
  });

  it("gives every check a verdict of OK, Flag or Can't tell", () => {
    const { out } = runWith(CLEAN);
    for (const id of SKILL_CHECKS()) expect(["OK", "Flag", "Can't tell"]).toContain(verdictOf(out, id));
    expect(out).toMatch(/Test Account \(id 123-456-7890\)/);
    expect(out).toMatch(/read-only/i);
  });

  it("returns OK on a clean account for every check the Script can read", () => {
    const { out } = runWith(CLEAN);
    for (const id of SKILL_CHECKS().filter((c) => c !== "3.1")) {
      expect([id, verdictOf(out, id)]).toEqual([id, "OK"]);
    }
  });

  it("says what it did not check: brand split, CRM outcomes and the closing theory", () => {
    const { out } = runWith(CLEAN);
    expect(out).toMatch(/not checked in Script: .*brand/i);
    expect(out).toMatch(/not checked in Script: .*CRM/i);
    expect(out).toMatch(/^THEORY .*not checked in Script: /m);
  });

  it("turns a check that throws into Can't tell and still runs the rest", () => {
    // A row missing its nested objects makes 2.6's code throw a TypeError.
    const { out } = runWith({ ...CLEAN, campaign: when([/ad_network_type/, [{}]], [/.*/, CLEAN.campaign]) });
    expect(verdictOf(out, "2.6")).toBe("Can't tell");
    expect(verdictOf(out, "2.7")).toBe("OK");
    expect(verdictOf(out, "3.3")).toBe("OK");
  });

  it("bounds every metrics query by segments.date, except the resources that take no date", () => {
    const { queries } = runWith(CLEAN);
    const dated = queries.filter((q) => /\bmetrics\./.test(q));
    expect(dated.length).toBeGreaterThan(8);
    for (const q of dated) expect([q, /segments\.date BETWEEN '\d{4}-\d{2}-\d{2}' AND '\d{4}-\d{2}-\d{2}'/.test(q)]).toEqual([q, true]);
  });
});

// ---------------------------------------------------------------- nothing to judge

// An account with no spend, no campaigns and no rows anywhere.
const EMPTY = {};
const SPEND_CHECKS = ["2.3", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10", "3.2", "3.3"];

describe("nothing to judge is Can't tell, never OK", () => {
  it("gives every spend, row or impression check Can't tell on an empty account", () => {
    const { out } = runWith(EMPTY);
    for (const id of SPEND_CHECKS) {
      expect([id, verdictOf(out, id)]).toEqual([id, "Can't tell"]);
      expect([id, /^ {2}(Evidence|Note): nothing to judge: .+ in the window\.$/m.test(block(out, id))]).toEqual([id, true]);
    }
  });

  it("leaves 2.1 and 2.4 alone: they read settings, not spend", () => {
    const { out } = runWith(EMPTY);
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(verdictOf(out, "2.4")).toBe("OK");
    expect(block(out, "2.1")).not.toMatch(/nothing to judge/);
    expect(block(out, "2.4")).not.toMatch(/nothing to judge/);
  });

  it("prints a header line when the account spent nothing in the window", () => {
    const empty = runWith(EMPTY).out;
    const header = empty.slice(0, empty.indexOf("CHECK "));
    expect(header).toMatch(/^Note: nothing to judge: .*0\.00 USD.* in the window/m);
    const clean = runWith(CLEAN).out;
    expect(clean.slice(0, clean.indexOf("CHECK "))).not.toMatch(/nothing to judge/);
  });

  it("2.6 is OK when Search spent and none of it went to partners or Display", () => {
    expect(verdictOf(runWith(CLEAN).out, "2.6")).toBe("OK");
  });

  it("2.6 is Can't tell when Search spent nothing, even with no partner spend", () => {
    const { out } = runWith({ ...CLEAN, campaign: when([/^SELECT campaign\.id, metrics\.cost_micros/, []], [/.*/, CLEAN.campaign]) });
    expect(verdictOf(out, "2.6")).toBe("Can't tell");
    expect(block(out, "2.6")).toMatch(/nothing to judge: no Search spend in the window/);
  });

  it("a flag still wins over nothing to judge", () => {
    const { out } = runWith({ ...EMPTY, campaign: when([/advertising_channel_type = 'SEARCH'$/, [camp(21, "NB Search")]], [/PRESENCE_OR_INTEREST/, [camp(21, "NB Search")]]) });
    expect(verdictOf(out, "2.5")).toBe("Flag");
    expect(verdictOf(out, "2.8")).toBe("Flag");
  });

  it("3.2 and 3.3 are Can't tell when no impression carries a rating", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when([/quality_info/, [quality(41, "Demo Terms", 21, "NB Search", 1000, "UNKNOWN", "UNKNOWN")]], [/.*/, CLEAN.keyword_view("x")]),
    });
    expect(verdictOf(out, "3.2")).toBe("Can't tell");
    expect(verdictOf(out, "3.3")).toBe("Can't tell");
  });
});

// ---------------------------------------------------------------- 2.1

describe("2.1 What the bidder is trained on", () => {
  it("flags a Primary micro action the bidder uses, and names the campaigns that bid on it", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(12, "Whitepaper Download", "DOWNLOAD")]]),
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(block(out, "2.1")).toMatch(/^ {2}Flag: .*Whitepaper Download \(id 12\).*NB Search \(id 21\)/m);
  });

  it("flags a Performance Max campaign that bids on a micro action and names it", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(12, "Whitepaper Download", "DOWNLOAD")]]),
      campaign: when([ENABLED_CAMPAIGNS, [camp(22, "PMax - All", { advertisingChannelType: "PERFORMANCE_MAX" })]], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(block(out, "2.1")).toMatch(/^ {2}Flag: .*Whitepaper Download \(id 12\).*PMax - All \(id 22\)/m);
  });

  it("does not flag a Primary engagement action whose account goal is not biddable (YouTube subscriptions)", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [
        conv(11, "Demo Request", "SUBMIT_LEAD_FORM"),
        conv(1024057909, "YouTube channel subscriptions", "ENGAGEMENT", "MANY_PER_CLICK", "YOUTUBE_HOSTED"),
      ]]),
      customer_conversion_goal: [cgoal("SUBMIT_LEAD_FORM", "WEBSITE", true), cgoal("ENGAGEMENT", "YOUTUBE_HOSTED", false)],
    });
    const b = block(out, "2.1");
    expect(verdictOf(out, "2.1")).toBe("OK");
    expect(b).not.toMatch(/Flag: .*YouTube/);
    expect(b).toMatch(/Note: .*YouTube channel subscriptions \(id 1024057909\).*no campaign bids on it/);
  });

  it("reads a campaign's custom goal: its actions are used for bidding there (Neon One case)", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [
        conv(11, "Demo Request", "SUBMIT_LEAD_FORM"),
        conv(7419708655, "Opportunity Import", "QUALIFIED_LEAD", "ONE_PER_CLICK", "WEBSITE", false),
        conv(6540639065, "Discovery", "QUALIFIED_LEAD", "MANY_PER_CLICK"),
        conv(1024057909, "YouTube channel subscriptions", "ENGAGEMENT", "MANY_PER_CLICK", "YOUTUBE_HOSTED"),
      ]]),
      customer_conversion_goal: [cgoal("SUBMIT_LEAD_FORM", "WEBSITE", true), cgoal("QUALIFIED_LEAD", "WEBSITE", true), cgoal("ENGAGEMENT", "YOUTUBE_HOSTED", false)],
      campaign: when([ENABLED_CAMPAIGNS, [
        camp(21, "NB Search", { advertisingChannelType: "SEARCH" }),
        camp(22, "VBB Search", { advertisingChannelType: "SEARCH" }),
        camp(23, "VBB Membership", { advertisingChannelType: "SEARCH" }),
      ]], [/.*/, CLEAN.campaign]),
      conversion_goal_campaign_config: [goalConfig(21, "CUSTOMER"), goalConfig(22, "CAMPAIGN", 6457628514), goalConfig(23, "CAMPAIGN", 6457628514)],
      custom_conversion_goal: [customGoal(6457628514, "Value Based Bidding Form + Opp", [7419708655, 6540639065])],
    });
    const b = block(out, "2.1");
    expect(verdictOf(out, "2.1")).toBe("Flag");
    const discovery = b.split("\n").find((l) => /Flag: .*Discovery \(id 6540639065\)/.test(l));
    expect(discovery).toMatch(/NB Search \(id 21\)/);
    expect(discovery).toMatch(/VBB Search \(id 22\)/);
    expect(b).not.toMatch(/Flag: .*YouTube/);
    const goalLine = b.split("\n").find((l) => /Evidence: Custom goal Value Based Bidding Form \+ Opp \(id 6457628514\)/.test(l));
    expect(goalLine).toMatch(/VBB Search \(id 22\)/);
    expect(goalLine).toMatch(/VBB Membership \(id 23\)/);
  });

  // Neon One: Submit lead form is bid on but recorded nothing; 2.2 reads imports only, so 2.1 says so.
  const zeroBid = (extra = {}) => ({
    ...CLEAN,
    conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [
      conv(11, "Demo Request", "SUBMIT_LEAD_FORM"),
      conv(958220281, "Submit lead form", "SUBMIT_LEAD_FORM"),
      { conversionAction: { ...conv(481044201, "New Lead Created in SF", "SUBMIT_LEAD_FORM").conversionAction, type: "SALESFORCE" } },
    ]]),
    customer: when(
      [TOTALS, [total(11, "Demo Request", 40)]],
      [/.*/, CLEAN.customer],
    ),
    ...extra,
  });

  it("notes a bid-on action that recorded 0 conversions in the window (Neon One Submit lead form)", () => {
    const b = block(runWith(zeroBid()).out, "2.1");
    expect(b).toMatch(/^ {2}Note: Submit lead form \(id 958220281\) is used for bidding but recorded 0 conversions in the window; remove it from bidding or fix its source\.$/m);
    expect(b).not.toMatch(/Note: Demo Request \(id 11\) is used for bidding but recorded 0/);
  });

  it("leaves a zero imported action to 2.2, so it is not said twice", () => {
    const { out } = runWith(zeroBid());
    expect(block(out, "2.1")).not.toMatch(/New Lead Created in SF \(id 481044201\) is used for bidding but recorded 0/);
  });

  it("does not note zero-conversion actions when the account spent nothing", () => {
    const { out } = runWith(zeroBid({
      customer: when([TOTALS, []], [/metrics\.cost_micros/, [{ metrics: { costMicros: "0" } }]], [/.*/, CLEAN.customer]),
    }));
    expect(block(out, "2.1")).not.toMatch(/recorded 0 conversions/);
  });

  it("does not change the 2.1 verdict when the conversions read fails", () => {
    const { out } = runWith(zeroBid({
      customer: when([TOTALS, new Error("boom")], [/.*/, CLEAN.customer]),
    }));
    expect(verdictOf(out, "2.1")).toBe("OK");
    expect(block(out, "2.1")).not.toMatch(/recorded 0 conversions/);
  });

  it("does not flag a Search campaign that bids on a micro goal", () => {
    const { out } = runWith({ ...CLEAN, campaign_conversion_goal: [goal(23, "Brand Search", "SEARCH", "PAGE_VIEW")] });
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("flags a lead action that counts every conversion per click", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(13, "Contact Form", "SUBMIT_LEAD_FORM", "MANY_PER_CLICK")]]),
    });
    expect(verdictOf(out, "2.1")).toBe("Flag");
    expect(block(out, "2.1")).toMatch(/^ {2}Flag: .*Contact Form \(id 13\)/m);
  });

  it("does not flag a purchase action counting every conversion", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(14, "Purchase", "PURCHASE", "MANY_PER_CLICK")]]),
    });
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("flags an account with nothing Primary", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, []]) });
    expect(verdictOf(out, "2.1")).toBe("Flag");
  });

  it("lists DEFAULT-category Primary actions for a by-hand name read", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(15, "Ebook Lead", "DEFAULT")]]),
    });
    expect(block(out, "2.1")).toContain("Ebook Lead (id 15)");
  });

  it("writes Can't tell with a UI pointer when the Primary read fails", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, new Error("boom")]) });
    expect(verdictOf(out, "2.1")).toBe("Can't tell");
    expect(block(out, "2.1")).toMatch(/Goals, Conversions/);
  });
});

// ---------------------------------------------------------------- 2.2

describe("2.2 Whether CRM outcomes reach the bidder", () => {
  it("flags an account with no imported CRM action", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: when([/type IN/, []], [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM")]]) });
    expect(verdictOf(out, "2.2")).toBe("Flag");
    expect(block(out, "2.2")).toMatch(/Flag: No imported/);
  });

  it("flags an imported action whose weekly counts stopped, and names it", () => {
    const { out } = runWith({
      ...CLEAN,
      customer: when(
        [/segments\.week/, [70, 63, 56, 49, 42].map((d) => weekly(31, "SQL Import", iso(d), 3))],
        [/auto_tagging_enabled/, [{ customer: { autoTaggingEnabled: true } }]],
      ),
    });
    expect(verdictOf(out, "2.2")).toBe("Flag");
    expect(block(out, "2.2")).toMatch(/Flag: .*SQL Import \(id 31\).*stopped/);
  });

  // SQL Import (31) is Primary and bid on; Status - Qualified (32) is Secondary.
  const twoImports = (owner32 = "customers/1234567890") => when(
    [/type IN/, [imported(31, "SQL Import", "UPLOAD_CLICKS", "customers/1234567890", true), imported(32, "Status - Qualified", "UPLOAD_CLICKS", owner32)]],
    [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(31, "SQL Import", "QUALIFIED_LEAD"), conv(32, "Status - Qualified", "QUALIFIED_LEAD", "ONE_PER_CLICK", "WEBSITE", false)]],
  );
  const weeksFor = (rows, totals = totalsOf(rows)) => when([/segments\.week/, rows], [TOTALS, totals], [/auto_tagging_enabled/, [{ customer: { autoTaggingEnabled: true } }]], [/metrics\.cost_micros/, [{ metrics: { costMicros: "1" } }]]);

  it("says which imported action recorded 0 conversions without concluding nothing reaches the bidder", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: twoImports(), customer: weeksFor([weekly(31, "SQL Import", iso(8), 4)]) });
    const b = block(out, "2.2");
    expect(b).toMatch(/Status - Qualified \(id 32\) recorded 0 conversions in the window/);
    expect(b).not.toMatch(/nothing from the CRM reaches the bidder/);
    expect(b).not.toMatch(/Import the first qualified CRM stage/);
  });

  it("concludes nothing reaches the bidder only when every imported action the bidder uses recorded 0", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: twoImports(), customer: weeksFor([weekly(32, "Status - Qualified", iso(8), 4)]) });
    const b = block(out, "2.2");
    expect(verdictOf(out, "2.2")).toBe("Flag");
    expect(b).toMatch(/Flag: .*nothing from the CRM reaches the bidder/);
    expect(b).toMatch(/SQL Import \(id 31\) is used for bidding but recorded 0 conversions in the window/);
    expect(b).not.toMatch(/Import the first qualified CRM stage/);
  });

  it("does not conclude nothing reaches the bidder when one bid-on import converts and another is zero", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when(
        [/type IN/, [imported(31, "SQL Import", "UPLOAD_CLICKS", "customers/1234567890", true), imported(32, "Status - Qualified", "UPLOAD_CLICKS", "customers/1234567890", true)]],
        [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(31, "SQL Import", "QUALIFIED_LEAD"), conv(32, "Status - Qualified", "QUALIFIED_LEAD")]],
      ),
      customer: weeksFor([weekly(31, "SQL Import", iso(8), 4)]),
    });
    const b = block(out, "2.2");
    expect(b).toMatch(/Status - Qualified \(id 32\) is used for bidding but recorded 0 conversions in the window; remove it from bidding or fix its source/);
    expect(b).not.toMatch(/nothing from the CRM reaches the bidder/);
  });

  it("prints the import Fix only when there is no imported action", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: when([/type IN/, []], [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM")]]) });
    expect(block(out, "2.2")).toMatch(/Fix: Import the first qualified CRM stage/);
  });

  // Neon One: Discovery is owned by the manager but its conversions read in this account.
  const neon = () => ({
    ...CLEAN,
    conversion_action: when(
      [/type IN/, [
        imported(481044201, "New Lead Created in SF", "UPLOAD_CLICKS", "customers/1234567890", true),
        imported(6540639065, "Salesforce - Opp Stage - 1 - Discovery", "UPLOAD_CLICKS", "customers/5716952954", true),
        imported(71, "Status - Qualified", "UPLOAD_CLICKS", "customers/5716952954"),
        imported(72, "T1 MQL", "UPLOAD_CLICKS", "customers/5716952954"),
      ]],
      [/.*/, [
        conv(11, "Demo Request", "SUBMIT_LEAD_FORM"),
        conv(481044201, "New Lead Created in SF", "QUALIFIED_LEAD"),
        conv(6540639065, "Salesforce - Opp Stage - 1 - Discovery", "QUALIFIED_LEAD"),
      ]],
    ),
    customer: weeksFor(
      [weekly(6540639065, "Salesforce - Opp Stage - 1 - Discovery", iso(8), 30), weekly(71, "Status - Qualified", iso(8), 40), weekly(72, "T1 MQL", iso(8), 50)],
      [total(6540639065, "Salesforce - Opp Stage - 1 - Discovery", 334.05), total(71, "Status - Qualified", 0, 381.9), total(72, "T1 MQL", 0, 460.9)],
    ),
  });

  it("reads a manager-owned import's conversions in this account (Neon One case)", () => {
    const { out } = runWith(neon());
    const b = block(out, "2.2");
    expect(b).not.toMatch(/nothing from the CRM reaches the bidder/);
    expect(b).toMatch(/Evidence: .*Salesforce - Opp Stage - 1 - Discovery \(id 6540639065\): 334 conversions/);
    expect(b).toMatch(/Note: New Lead Created in SF \(id 481044201\) is used for bidding but recorded 0 conversions in the window; remove it from bidding or fix its source\./);
    expect(["OK", "Flag"]).toContain(verdictOf(out, "2.2"));
    expect(b).not.toMatch(/^ {2}Flag:/m);
  });

  it("lists manager-owned imports on one Note line", () => {
    const { out } = runWith(neon());
    const lines = block(out, "2.2").split("\n").filter((l) => /owned by another account/.test(l));
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/Salesforce - Opp Stage - 1 - Discovery \(id 6540639065\).*Status - Qualified \(id 71\).*T1 MQL \(id 72\)/);
  });

  it("counts a manager-owned bid-on import at 0 toward nothing reaches the bidder", () => {
    const n = neon();
    n.customer = weeksFor([], [total(6540639065, "Salesforce - Opp Stage - 1 - Discovery", 0)]);
    const b = block(runWith(n).out, "2.2");
    expect(b).toMatch(/Flag: .*nothing from the CRM reaches the bidder/);
  });

  it("flags auto-tagging off", () => {
    const { out } = runWith({
      ...CLEAN,
      customer: when(
        [/segments\.week/, [weekly(31, "SQL Import", iso(8), 4)]],
        [/auto_tagging_enabled/, [{ customer: { autoTaggingEnabled: false } }]],
      ),
    });
    expect(verdictOf(out, "2.2")).toBe("Flag");
    expect(block(out, "2.2")).toMatch(/Flag: Auto-tagging is off/);
  });

  it("does not call auto-tagging on when the field does not come back", () => {
    const { out } = runWith({
      ...CLEAN,
      customer: when(
        [/segments\.week/, [weekly(31, "SQL Import", iso(8), 4)]],
        [/auto_tagging_enabled/, [{ customer: {} }]],
      ),
    });
    expect(block(out, "2.2")).not.toMatch(/Auto-tagging is on/);
    expect(block(out, "2.2")).toMatch(/Note: Auto-tagging did not come back/);
  });

  it("notes an imported action owned by another account", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import", "UPLOAD_CLICKS", "customers/999")]], [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM")]]),
    });
    expect(block(out, "2.2")).toMatch(/Note: Imported actions owned by another account \(id 999\), usually a manager, read here: SQL Import \(id 31\)\./);
  });
});

// ---------------------------------------------------------------- 2.3

describe("2.3 Whether CRM uploads are accepted", () => {
  const withUploads = (rows, daily = []) => ({
    ...CLEAN,
    offline_conversion_upload_conversion_action_summary: when([/daily_summaries/, daily], [/.*/, rows]),
  });

  it("flags NEEDS_ATTENTION with the top error, and says when the action is Primary", () => {
    const { out } = runWith({
      ...withUploads([
        upload(11, "Demo Request", "NEEDS_ATTENTION", 40, 100, {
          alerts: [
            { error: { conversionUploadError: "EXPIRED_EVENT" }, errorPercentage: 0.1 },
            { error: { conversionUploadError: "UNPARSEABLE_GCLID" }, errorPercentage: 0.5 },
          ],
        }),
      ]),
    });
    const b = block(out, "2.3");
    expect(verdictOf(out, "2.3")).toBe("Flag");
    expect(b).toMatch(/Flag: .*Demo Request \(id 11\).*NEEDS_ATTENTION.*UNPARSEABLE_GCLID/);
    expect(b).toMatch(/The bidder uses it/);
  });

  it("does not flag an upload whose only errors are duplicates", () => {
    const { out } = runWith(
      withUploads([
        upload(31, "SQL Import", "NEEDS_ATTENTION", 98, 100, {
          alerts: [{ error: { conversionUploadError: "CLICK_CONVERSION_ALREADY_EXISTS" }, errorPercentage: 0.02 }],
        }),
      ]),
    );
    expect(verdictOf(out, "2.3")).toBe("OK");
  });

  it("flags NO_RECENT_UPLOAD", () => {
    const { out } = runWith(withUploads([upload(31, "SQL Import", "NO_RECENT_UPLOAD", 10, 10)]));
    expect(verdictOf(out, "2.3")).toBe("Flag");
    expect(block(out, "2.3")).toMatch(/Flag: .*SQL Import \(id 31\).*NO_RECENT_UPLOAD/);
  });

  it("flags successful well below total", () => {
    const { out } = runWith(withUploads([upload(31, "SQL Import", "EXCELLENT", 50, 100)]));
    expect(verdictOf(out, "2.3")).toBe("Flag");
    expect(block(out, "2.3")).toMatch(/Flag: .*SQL Import \(id 31\).*50 of 100/);
  });

  it("flags failed counts on most days", () => {
    const days = [1, 2, 3, 4].map((d) => ({ uploadDate: iso(d), successfulCount: "5", failedCount: d < 4 ? "2" : "0", pendingCount: "0" }));
    const { out } = runWith(
      withUploads([upload(31, "SQL Import", "EXCELLENT", 98, 100)], [
        { offlineConversionUploadConversionActionSummary: { conversionActionId: "31", conversionActionName: "SQL Import", dailySummaries: days } },
      ]),
    );
    expect(verdictOf(out, "2.3")).toBe("Flag");
    expect(block(out, "2.3")).toMatch(/Flag: .*SQL Import \(id 31\).*failed on 3 of 4 days/);
  });

  it("writes Can't tell when imported actions exist but no upload summary comes back", () => {
    const { out } = runWith(withUploads([]));
    expect(verdictOf(out, "2.3")).toBe("Can't tell");
    expect(block(out, "2.3")).toMatch(/Goals, Conversions, Uploads/);
  });

  it("writes Can't tell when the summary read fails", () => {
    const { out } = runWith({ ...CLEAN, offline_conversion_upload_conversion_action_summary: new Error("Unrecognized resource") });
    expect(verdictOf(out, "2.3")).toBe("Can't tell");
    expect(block(out, "2.3")).toMatch(/Unrecognized resource/);
  });
});

// ---------------------------------------------------------------- 2.4

describe("2.4 Auto-applied recommendations", () => {
  it("flags an enabled auto-apply subscription for keywords or budgets", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [sub("USE_BROAD_MATCH_KEYWORD")] });
    expect(verdictOf(out, "2.4")).toBe("Flag");
    expect(block(out, "2.4")).toMatch(/^ {2}Flag: .*USE_BROAD_MATCH_KEYWORD/m);
  });

  it("lists but does not flag an enabled subscription that changes no targeting, bid or budget", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [sub("RESPONSIVE_SEARCH_AD_ASSET")] });
    expect(verdictOf(out, "2.4")).toBe("OK");
    expect(block(out, "2.4")).toMatch(/Evidence: .*RESPONSIVE_SEARCH_AD_ASSET/);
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
    expect(block(out, "2.4")).toMatch(/GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION.*AD_GROUP_CRITERION.*2/);
  });

  it("says Can't tell, not risky, for an enabled type the API can't name", () => {
    const row = sub("UNKNOWN");
    row.recommendationSubscription.resourceName = "customers/1234567890/recommendationSubscriptions/1";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row] });
    const b = block(out, "2.4");
    expect(verdictOf(out, "2.4")).toBe("Can't tell");
    expect(b).not.toMatch(/changes targeting, bidding or spend/);
    expect(b).toMatch(/Note: An auto-apply type Google's API can't name in this version is on; check Recommendations, Auto-apply in the UI/);
  });

  it("still flags a known risky type next to an unnamed one", () => {
    const row = sub("UNKNOWN");
    row.recommendationSubscription.resourceName = "customers/1234567890/recommendationSubscriptions/1";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row, sub("CAMPAIGN_BUDGET")] });
    expect(verdictOf(out, "2.4")).toBe("Flag");
  });

  it("ignores subscriptions that are not ENABLED", () => {
    const row = sub("UNKNOWN");
    row.recommendationSubscription.status = "PAUSED";
    row.recommendationSubscription.resourceName = "customers/1234567890/recommendationSubscriptions/1";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row] });
    expect(verdictOf(out, "2.4")).toBe("OK");
    expect(block(out, "2.4")).toMatch(/Evidence: 0 enabled auto-apply/);
  });

  it("reads the subscription type from resource_name when type is UNKNOWN", () => {
    const row = sub("CAMPAIGN_BUDGET");
    row.recommendationSubscription.type = "UNKNOWN";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row] });
    expect(block(out, "2.4")).toContain("CAMPAIGN_BUDGET");
    expect(verdictOf(out, "2.4")).toBe("Flag");
  });

  it("writes Can't tell with a UI pointer when a read fails, and still runs the other checks", () => {
    const { out } = runWith({ ...CLEAN, recommendation_subscription: new Error("Unrecognized field") });
    expect(verdictOf(out, "2.4")).toBe("Can't tell");
    expect(block(out, "2.4")).toMatch(/Unrecognized field/);
    expect(block(out, "2.4")).toMatch(/Recommendations.*Auto-apply/);
    expect(verdictOf(out, "2.1")).toBe("OK");
  });

  it("bounds the change_event read by both dates and a LIMIT", () => {
    const { queries } = runWith(CLEAN);
    const q = queries.find((x) => /FROM\s+change_event/.test(x));
    expect(q).toMatch(/change_event\.change_date_time >= '\d{4}-\d{2}-\d{2}'/);
    expect(q).toMatch(/change_event\.change_date_time <= '\d{4}-\d{2}-\d{2}'/);
    expect(q).toMatch(/LIMIT \d+/);
  });
});

// ---------------------------------------------------------------- 2.5

describe("2.5 Broad match with few negatives", () => {
  it("flags a campaign with most keyword spend on broad under Manual CPC or Maximize Clicks", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when([/quality_info/, CLEAN.keyword_view("quality_info")], [/.*/, [
        kw(24, "NB Generic", "TARGET_SPEND", "BROAD", 800), kw(24, "NB Generic", "TARGET_SPEND", "EXACT", 200),
      ]]),
    });
    expect(verdictOf(out, "2.5")).toBe("Flag");
    expect(block(out, "2.5")).toMatch(/Flag: NB Generic \(id 24\).*80%.*broad/);
  });

  it("does not flag mostly-broad spend under Maximize Conversions when 2.1 found a deliberate Primary", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when([/quality_info/, CLEAN.keyword_view("quality_info")], [/.*/, [kw(21, "NB Search", "MAXIMIZE_CONVERSIONS", "BROAD", 800)]]),
    });
    expect(verdictOf(out, "2.5")).toBe("OK");
  });

  it("flags mostly-broad spend under Maximize Conversions when 2.1 found only micro Primaries", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(12, "Whitepaper Download", "DOWNLOAD")]]),
      keyword_view: when([/quality_info/, CLEAN.keyword_view("quality_info")], [/.*/, [kw(21, "NB Search", "MAXIMIZE_CONVERSIONS", "BROAD", 800)]]),
    });
    expect(verdictOf(out, "2.5")).toBe("Flag");
    expect(block(out, "2.5")).toMatch(/Flag: NB Search \(id 21\).*broad/);
  });

  it("flags an enabled Search campaign with no negatives of any kind", () => {
    const { out } = runWith({ ...CLEAN, campaign_criterion: [] });
    expect(verdictOf(out, "2.5")).toBe("Flag");
    expect(block(out, "2.5")).toMatch(/Flag: NB Search \(id 21\) has no negative keywords/);
  });

  it("counts a shared negative list or ad-group negatives as negatives", () => {
    const shared = runWith({
      ...CLEAN,
      campaign_criterion: [],
      campaign_shared_set: [{ campaign: { id: "21" }, sharedSet: { id: "71", name: "Master Negatives", memberCount: "120" } }],
    });
    expect(verdictOf(shared.out, "2.5")).toBe("OK");
    expect(block(shared.out, "2.5")).toMatch(/Master Negatives \(id 71\)/);
    const adGroup = runWith({ ...CLEAN, campaign_criterion: [], ad_group_criterion: [{ campaign: { id: "21" }, adGroupCriterion: { criterionId: "5" } }] });
    expect(verdictOf(adGroup.out, "2.5")).toBe("OK");
  });

  it("flags job-seeker, free and definition queries among the top spend", () => {
    const { out } = runWith({
      ...CLEAN,
      search_term_view: [term("endpoint security jobs", 21, "NB Search", 40), term("what is dlp", 21, "NB Search", 30), term("dlp software", 21, "NB Search", 20, 1)],
    });
    const b = block(out, "2.5");
    expect(verdictOf(out, "2.5")).toBe("Flag");
    expect(b).toMatch(/Flag: .*"endpoint security jobs".*NB Search \(id 21\)/);
    expect(b).toMatch(/Flag: .*"what is dlp"/);
    expect(b).not.toMatch(/Flag: .*"dlp software"/);
  });

  it("says the brand split is not checked in Script", () => {
    const { out } = runWith(CLEAN);
    expect(block(out, "2.5")).toMatch(/not checked in Script: .*brand/i);
  });
});

// ---------------------------------------------------------------- 2.6

describe("2.6 Search Partners and Display expansion", () => {
  it("flags partner or Display spend with no conversions there, and names the campaign", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when(
        [/target_partner_search_network/, [camp(21, "NB Search")]],
        [/ad_network_type/, [net(21, "NB Search", "SEARCH_PARTNERS", 120, 0)]],
        [/.*/, CLEAN.campaign],
      ),
    });
    expect(verdictOf(out, "2.6")).toBe("Flag");
    expect(block(out, "2.6")).toMatch(/Flag: NB Search \(id 21\).*SEARCH_PARTNERS.*120\.00 USD.*0 conversions/);
  });

  it("lists campaigns with partners or Display switched on, and does not flag spend that converts", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when(
        [/target_partner_search_network/, [camp(21, "NB Search")]],
        [/target_content_network/, [camp(21, "NB Search")]],
        [/ad_network_type/, [net(21, "NB Search", "CONTENT", 50, 3)]],
        [/.*/, CLEAN.campaign],
      ),
    });
    const b = block(out, "2.6");
    expect(verdictOf(out, "2.6")).toBe("OK");
    expect(b).toMatch(/Evidence: .*Search Partners on: NB Search \(id 21\)/);
    expect(b).toMatch(/Evidence: .*Display expansion on: NB Search \(id 21\)/);
  });
});

// ---------------------------------------------------------------- 2.7

describe("2.7 Performance Max and AI Max", () => {
  const pmax = [camp(51, "PMax - All", { biddingStrategyType: "MAXIMIZE_CONVERSIONS" })];
  pmax[0].metrics = { costMicros: String(500e6), conversions: 4 };

  it("flags Performance Max spending while 2.1 found no deliberate Primary", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [conv(12, "Whitepaper Download", "DOWNLOAD")]]),
      campaign: when([/PERFORMANCE_MAX/, pmax], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.7")).toBe("Flag");
    expect(block(out, "2.7")).toMatch(/Flag: PMax - All \(id 51\)/);
  });

  it("does not flag Performance Max when 2.1 found a deliberate Primary", () => {
    const { out } = runWith({ ...CLEAN, campaign: when([/PERFORMANCE_MAX/, pmax], [/.*/, CLEAN.campaign]) });
    expect(verdictOf(out, "2.7")).toBe("OK");
    expect(block(out, "2.7")).toMatch(/Evidence: .*PMax - All \(id 51\)/);
  });

  it("flags AI Max on a brand or competitor campaign", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/enable_ai_max/, [camp(52, "Brand - Exact"), camp(53, "NB AI Max Test")]], [/.*/, CLEAN.campaign]),
    });
    const b = block(out, "2.7");
    expect(verdictOf(out, "2.7")).toBe("Flag");
    expect(b).toMatch(/Flag: AI Max is on for Brand - Exact \(id 52\)/);
    expect(b).not.toMatch(/Flag: .*NB AI Max Test/);
  });

  it("matches final URLs that carry {ignore} segments and tracking parameters (Neon One case)", () => {
    const { out } = runWith({
      ...CLEAN,
      landing_page_view: [page("https://NeonOne.com/l/donor-management/{ignore}?utm_source=google&utm_term={keyword}", 500, 900, 20)],
      expanded_landing_page_view: [expanded("https://neonone.com/l/donor-management?utm_source=google&gclid=abc", 500, 900, 20)],
    });
    expect(block(out, "2.7")).not.toMatch(/not any final URL/);
  });

  it("flags AI Max on a competitor campaign whose name uses underscores", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/enable_ai_max/, [camp(12105391811, "google_bofu_neon_crm_competitor")]], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.7")).toBe("Flag");
    expect(block(out, "2.7")).toMatch(/Flag: AI Max is on for google_bofu_neon_crm_competitor \(id 12105391811\)/);
  });

  it("lists expanded destinations that are not any final URL for a by-hand read", () => {
    const { out } = runWith({
      ...CLEAN,
      expanded_landing_page_view: [expanded("https://example.com/demo?gclid=1", 400, 800, 18), expanded("https://example.com/blog/what-is-dlp", 90, 100, 0)],
    });
    expect(block(out, "2.7")).toMatch(/Note: .*https:\/\/example\.com\/blog\/what-is-dlp/);
    expect(block(out, "2.7")).not.toMatch(/Note: .*example\.com\/demo/);
  });
});

// ---------------------------------------------------------------- 2.8

describe("2.8 Location: presence or interest", () => {
  it("flags a campaign on presence or interest", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/PRESENCE_OR_INTEREST/, [camp(21, "NB Search")]], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.8")).toBe("Flag");
    expect(block(out, "2.8")).toMatch(/Flag: NB Search \(id 21\) targets people searching about/);
  });

  it("flags interest-only spend with no conversions and names the country", () => {
    const { out } = runWith({
      ...CLEAN,
      geographic_view: [
        { geographicView: { countryCriterionId: "2356" }, metrics: { costMicros: String(80e6), conversions: 0 } },
        { geographicView: { countryCriterionId: "2356" }, metrics: { costMicros: String(20e6), conversions: 0 } },
      ],
      geo_target_constant: [{ geoTargetConstant: { id: "2356", name: "India" } }],
    });
    expect(verdictOf(out, "2.8")).toBe("Flag");
    expect(block(out, "2.8")).toMatch(/Flag: .*India \(id 2356\).*100\.00 USD/);
  });
});

// ---------------------------------------------------------------- 2.9

describe("2.9 Landing-page destinations", () => {
  it("flags one page taking most spend at well under the rest's conversion rate", () => {
    const { out } = runWith({
      ...CLEAN,
      landing_page_view: [page("https://example.com/", 1000, 800, 5), page("https://example.com/demo", 200, 200, 10)],
    });
    expect(verdictOf(out, "2.9")).toBe("Flag");
    expect(block(out, "2.9")).toMatch(/Flag: https:\/\/example\.com\/ takes 80% of spend/);
  });

  it("flags a tracking template without {lpurl}", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/tracking_url_template/, [camp(21, "NB Search", { trackingUrlTemplate: "https://track.example.com/?u=x" })]], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.9")).toBe("Flag");
    expect(block(out, "2.9")).toMatch(/Flag: NB Search \(id 21\).*tracking template.*\{lpurl\}/);
  });

  it("says redirects that drop the click ID are not checked in Script", () => {
    const { out } = runWith(CLEAN);
    expect(block(out, "2.9")).toMatch(/not checked in Script: .*redirect/i);
  });
});

// ---------------------------------------------------------------- 2.10

describe("2.10 Budget, and limited by budget", () => {
  it("flags a budget-constrained campaign with its budget, cost per conversion and lost share", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/primary_status_reasons/, [budgetRow(21, "NB Search", { reasons: ["BUDGET_CONSTRAINED"], lostBudget: 0.0999 })]], [/.*/, CLEAN.campaign]),
    });
    const b = block(out, "2.10");
    expect(verdictOf(out, "2.10")).toBe("Flag");
    expect(b).toMatch(/Flag: NB Search \(id 21\) is limited by budget/);
    expect(b).toMatch(/under 10%/);
  });

  it("flags a daily budget below the cost per conversion", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/primary_status_reasons/, [budgetRow(21, "NB Search", { budget: 50, cost: 9000, conversions: 30 })]], [/.*/, CLEAN.campaign]),
    });
    expect(verdictOf(out, "2.10")).toBe("Flag");
    expect(block(out, "2.10")).toMatch(/Flag: NB Search \(id 21\).*daily budget 50\.00 USD.*300\.00 USD/);
  });
});

// ---------------------------------------------------------------- 3.x

describe("3. Asset checks", () => {
  it("3.1 is Can't tell: matching offer to intent is not checked in Script", () => {
    const { out } = runWith(CLEAN);
    expect(verdictOf(out, "3.1")).toBe("Can't tell");
    expect(block(out, "3.1")).toMatch(/not checked in Script: /);
  });

  it("3.2 flags most impressions on below-average expected CTR and names the ad group", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when(
        [/quality_info/, [quality(41, "Demo Terms", 21, "NB Search", 700, "BELOW_AVERAGE"), quality(42, "Pricing", 21, "NB Search", 300, "AVERAGE")]],
        [/.*/, CLEAN.keyword_view("x")],
      ),
    });
    expect(verdictOf(out, "3.2")).toBe("Flag");
    expect(block(out, "3.2")).toMatch(/Flag: 70% of impressions/);
    expect(block(out, "3.2")).toMatch(/Demo Terms \(id 41\) in NB Search \(id 21\)/);
  });

  it("3.2 judges on non-brand, non-competitor impressions and reports both shares", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when(
        [/quality_info/, [
          quality(61, "Givebutter", 12105391811, "google_bofu_neon_crm_competitor", 900, "BELOW_AVERAGE", "BELOW_AVERAGE"),
          quality(41, "Demo Terms", 21, "NB Search", 100, "AVERAGE"),
        ]],
        [/.*/, CLEAN.keyword_view("x")],
      ),
    });
    const b = block(out, "3.2");
    expect(verdictOf(out, "3.2")).toBe("OK");
    expect(verdictOf(out, "3.3")).toBe("OK");
    expect(b).toMatch(/Evidence: .*all campaigns: 90% of 1000/);
    expect(b).toMatch(/Evidence: .*excluding brand and competitor campaigns \(by name\): 0% of 100/);
  });

  it("3.2 lists top offenders only from non-brand, non-competitor campaigns", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when(
        [/quality_info/, [
          quality(61, "Givebutter", 12105391811, "google_bofu_neon_crm_competitor", 900, "BELOW_AVERAGE"),
          quality(41, "Demo Terms", 21, "NB Search", 700, "BELOW_AVERAGE"),
          quality(42, "Pricing", 21, "NB Search", 300, "AVERAGE"),
        ]],
        [/.*/, CLEAN.keyword_view("x")],
      ),
    });
    const flag = block(out, "3.2").split("\n").find((l) => l.startsWith("  Flag:"));
    expect(flag).toMatch(/70% of impressions/);
    expect(flag).toMatch(/Demo Terms \(id 41\)/);
    expect(flag).not.toMatch(/Givebutter/);
  });

  it("3.3 flags most impressions on below-average landing page experience", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when(
        [/quality_info/, [quality(41, "Demo Terms", 21, "NB Search", 900, "AVERAGE", "BELOW_AVERAGE"), quality(42, "Pricing", 21, "NB Search", 100, "AVERAGE")]],
        [/.*/, CLEAN.keyword_view("x")],
      ),
    });
    expect(verdictOf(out, "3.3")).toBe("Flag");
    expect(block(out, "3.3")).toMatch(/Flag: 90% of impressions/);
    expect(block(out, "3.3")).toMatch(/not checked in Script: .*page/i);
  });
});

// ---------------------------------------------------------------- names and query shape

/** Every check's flag-raising rows at once, so every query path runs. */
const FULL = {
  ...CLEAN,
  conversion_action: when([/type IN/, [imported(31, "SQL Import", "UPLOAD_CLICKS", "customers/999")]], [/.*/, [conv(12, "Whitepaper Download", "DOWNLOAD", "MANY_PER_CLICK")]]),
  campaign_conversion_goal: [goal(22, "PMax - All", "PERFORMANCE_MAX", "DOWNLOAD")],
  geographic_view: [{ geographicView: { countryCriterionId: "2356" }, metrics: { costMicros: String(80e6), conversions: 0 } }],
  geo_target_constant: [{ geoTargetConstant: { id: "2356", name: "India" } }],
  campaign: when(
    [/PRESENCE_OR_INTEREST/, [camp(21, "NB Search")]],
    [/enable_ai_max/, [camp(52, "Brand - Exact")]],
    [/target_partner_search_network/, [camp(21, "NB Search")]],
    [/ad_network_type/, [net(21, "NB Search", "SEARCH_PARTNERS", 120, 0)]],
    [/primary_status_reasons/, [budgetRow(21, "NB Search", { reasons: ["BUDGET_CONSTRAINED"], budget: 10 })]],
    [/.*/, CLEAN.campaign],
  ),
  campaign_criterion: [],
};

describe("names and query shape", () => {
  it("never prints a bare id", () => {
    const { out } = runWith(FULL);
    expect(out).toMatch(/\(id \d+\)/);
    const ids = [...out.matchAll(/\bid\b/g)].map((m) => m.index);
    for (const i of ids) expect(out.slice(i - 1, i)).toBe("(");
  });

  it("every query names real Google Ads API resources, fields and enum values", () => {
    const { queries } = runWith(FULL);
    expect(queries.length).toBeGreaterThan(25);
    const problems = queries.flatMap(gaqlProblems);
    expect(problems).toEqual([]);
  });

  it("the query checker catches a misspelled field and a bad enum value (it can go red)", () => {
    expect(gaqlProblems("SELECT campaign.nme FROM campaign")).not.toEqual([]);
    expect(gaqlProblems("SELECT campaign.id FROM campaign WHERE campaign.status = 'ON'")).not.toEqual([]);
    expect(gaqlProblems("SELECT campaign.id FROM campain")).not.toEqual([]);
    expect(gaqlProblems("SELECT campaign.id FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSD')")).not.toEqual([]);
    expect(gaqlProblems("SELECT campaign.id FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED')")).toEqual([]);
  });
});

// ---------------------------------------------------------------- GAQL checker

let PROTO;
function proto() {
  if (!PROTO) {
    const root = JSON.parse(readFileSync(PROTOS_PATH, "utf8"));
    const g = root.nested.google.nested.ads.nested.googleads.nested;
    const version = Object.keys(g)[0];
    PROTO = { root, ns: g[version].nested, prefix: `google.ads.googleads.${version}.` };
  }
  return PROTO;
}

const pascal = (s) => s.split("_").map((p) => p[0].toUpperCase() + p.slice(1)).join("");

function lookupPath(dotted) {
  let node = proto().root;
  for (const part of dotted.split(".")) {
    node = node && node.nested && node.nested[part];
  }
  return node;
}

function resolveType(typeName, scope) {
  if (typeName.includes(".")) return lookupPath(typeName);
  const { ns } = proto();
  return (scope.nested && scope.nested[typeName]) || ns.common.nested[typeName] || ns.resources.nested[typeName];
}

function resourceType(name) {
  const { ns } = proto();
  if (name === "metrics") return ns.common.nested.Metrics;
  if (name === "segments") return ns.common.nested.Segments;
  return ns.resources.nested[pascal(name)];
}

/** The proto field at a GAQL path, or null. */
function fieldAt(path) {
  const [res, ...rest] = path.split(".");
  let type = resourceType(res);
  let field = null;
  for (const part of rest) {
    if (!type || !type.fields) return null;
    field = type.fields[part];
    if (!field) return null;
    const next = resolveType(field.type, type);
    type = next && next.fields ? next : next;
  }
  return field;
}

function enumValues(field) {
  const t = field && field.type && field.type.includes(".enums.") ? lookupPath(field.type) : null;
  return t && t.values ? Object.keys(t.values) : null;
}

function gaqlProblems(query) {
  const problems = [];
  const from = /\bFROM\s+(\w+)/.exec(query)[1];
  if (!resourceType(from)) problems.push(`unknown resource ${from}`);
  const bare = query.replace(/'[^']*'/g, "''");
  const paths = new Set(bare.match(/\b[a-z][a-z_0-9]*(?:\.[a-z][a-z_0-9]*)+\b/g) || []);
  for (const p of paths) if (!fieldAt(p)) problems.push(`unknown field ${p} in: ${query}`);
  for (const m of query.matchAll(/\b([a-z][a-z_0-9.]+)\s*(=|IN)\s*(\('[^)]*\)|'[^']*')/g)) {
    const values = enumValues(fieldAt(m[1]));
    if (!values) continue;
    for (const v of m[3].match(/'([^']*)'/g).map((x) => x.slice(1, -1))) {
      if (!values.includes(v)) problems.push(`bad enum ${m[1]} = ${v}`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------- SUMMARY and wrapping

const LINE_WIDTH = 90;
const DISCOVERY = "Salesforce - Opp Stage - 1 - Discovery";

// Modelled on the Neon One run: 2.1 counts Discovery per click, 2.7 AI Max on a competitor
// campaign, 2.10 two campaigns under one conversion a day, 3.2 and 3.3 below average.
const NEON_RUN = {
  ...CLEAN,
  conversion_action: when([/type IN/, [imported(31, "SQL Import")]], [/.*/, [
    conv(11, "Demo Request", "SUBMIT_LEAD_FORM"),
    conv(6540639065, DISCOVERY, "QUALIFIED_LEAD", "MANY_PER_CLICK"),
  ]]),
  campaign: when(
    [/enable_ai_max/, [camp(12105391811, "google_bofu_neon_crm_competitor")]],
    [/primary_status_reasons/, [
      budgetRow(21, "google_search_nonbrand_donor", { budget: 50, cost: 9000, conversions: 30 }),
      budgetRow(22, "google_search_nonbrand_crm", { budget: 40, cost: 6000, conversions: 20 }),
    ]],
    [/.*/, CLEAN.campaign],
  ),
  keyword_view: when(
    [/quality_info/, [
      quality(41, "Donor Management", 21, "google_search_nonbrand_donor", 700, "BELOW_AVERAGE", "BELOW_AVERAGE"),
      quality(42, "Pricing", 21, "google_search_nonbrand_donor", 300, "AVERAGE"),
    ]],
    [/.*/, CLEAN.keyword_view("x")],
  ),
};

/** The SUMMARY lines (joined back), from "SUMMARY" up to, not including, "DETAILS". */
function summaryOf(out) {
  const lines = out.split("\n");
  const start = lines.indexOf("SUMMARY");
  const end = lines.indexOf("DETAILS");
  return start < 0 || end < start ? [] : lines.slice(start, end);
}

/** The sub-lines under one SUMMARY heading, without the "    - " bullet. */
function itemsUnder(summary, heading) {
  const i = summary.findIndex((l) => l.startsWith(heading));
  const items = [];
  for (let j = i + 1; j < summary.length && summary[j].startsWith("    - "); j++) items.push(summary[j].slice(6));
  return items;
}

const ENUM_TOKEN = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/;
const HEADINGS = /^(SUMMARY|Fix this first:|Also flagged:|Check by hand:|Looks fine:|DETAILS)/;

describe("SUMMARY before DETAILS", () => {
  it("prints SUMMARY after the header note and before the first CHECK, with its headings in order", () => {
    for (const tables of [CLEAN, NEON_RUN, FULL, EMPTY]) {
      const lines = runWith(tables).raw.split("\n");
      const heads = lines.filter((l) => HEADINGS.test(l)).map((l) => HEADINGS.exec(l)[1]);
      expect(heads).toEqual(["SUMMARY", "Fix this first:", "Also flagged:", "Check by hand:", "Looks fine:", "DETAILS"]);
      const summary = lines.indexOf("SUMMARY");
      expect(summary).toBeGreaterThan(lines.findIndex((l) => /^Note: not checked in Script/.test(l)));
      expect(summary).toBeLessThan(lines.findIndex((l) => l.startsWith("CHECK ")));
      expect(lines.indexOf("DETAILS")).toBeLessThan(lines.findIndex((l) => l.startsWith("CHECK ")));
    }
  });

  it("puts the first flag in check order first: 2.1 counting Discovery per click (Neon One run)", () => {
    const summary = summaryOf(runWith(NEON_RUN).out);
    const fix = summary.indexOf("Fix this first: Google's bidding counts every conversion per click for " +
      `'${DISCOVERY}', so one lead can count several times.`);
    expect(fix).toBeGreaterThan(0);
    expect(summary[fix + 1]).toBe("    Do: set that action to count one conversion per click.");
    expect(summary[fix + 2]).toBe("    If it works: reported conversions drop to real lead counts and cost per lead settles over 6+ weeks.");
    const also = itemsUnder(summary, "Also flagged:");
    expect(also.length).toBe(5);
    expect(also[0]).toMatch(/AI Max.*'google_bofu_neon_crm_competitor'/);
    expect(also[1]).toMatch(/'google_search_nonbrand_donor'.*budget/);
    expect(also[2]).toMatch(/'google_search_nonbrand_crm'.*budget/);
    expect(also[3]).toMatch(/click-through rate/);
    expect(also[4]).toMatch(/landing page experience/);
    expect(also.join("\n")).not.toMatch(/Discovery/);
  });

  it("lists at most 5 other flags, then says how many more are in the details", () => {
    const { out } = runWith(FULL);
    const flags = out.split("\n").filter((l) => l.startsWith("  Flag: ")).length;
    expect(flags).toBeGreaterThan(7);
    const also = itemsUnder(summaryOf(out), "Also flagged:");
    expect(also.length).toBe(6);
    expect(also[5]).toBe(`and ${flags - 6} more in the details below.`);
  });

  it("keeps IDs and API enum names out of the SUMMARY", () => {
    for (const tables of [NEON_RUN, FULL, EMPTY, CLEAN]) {
      const text = summaryOf(runWith(tables).out).join("\n");
      expect(text).not.toMatch(/\(id /);
      expect(text).not.toMatch(ENUM_TOKEN);
      expect(text).not.toMatch(/\b(Claude|GAQL|AdsApp|Logger)\b/);
      expect(text.replace(/cost per acquisition \(CPA\)/, "")).not.toMatch(/\(see \d|\bCTR\b|\bCPA\b|a expected/);
    }
    expect(ENUM_TOKEN.test("counts MANY_PER_CLICK")).toBe(true);
  });

  it("spells out CRM on its first use in the SUMMARY", () => {
    const text = summaryOf(runWith(FULL).out).join("\n");
    const first = text.indexOf("CRM");
    expect(first).toBeGreaterThan(0);
    expect(text.slice(first - "customer relationship management (".length, first)).toBe("customer relationship management (");
  });

  it("says nothing needs fixing first on a clean account and points at Check by hand", () => {
    const summary = summaryOf(runWith(CLEAN).out);
    const fix = summary.find((l) => l.startsWith("Fix this first:"));
    expect(fix).toMatch(/^Fix this first: nothing\. .*Check by hand/);
    expect(summary.some((l) => /^ {4}(Do|If it works):/.test(l))).toBe(false);
    expect(itemsUnder(summary, "Also flagged:")).toEqual(["nothing else."]);
  });

  it("lists Can't tell checks under Check by hand, and the rest that look fine", () => {
    const clean = summaryOf(runWith(CLEAN).out);
    expect(itemsUnder(clean, "Check by hand:").some((l) => /^Offer: /.test(l))).toBe(false);
    const fine = clean.find((l) => l.startsWith("Looks fine:"));
    expect(fine).toMatch(/Budget/);
    expect(fine).not.toMatch(/Offer/);

    const empty = itemsUnder(summaryOf(runWith(EMPTY).out), "Check by hand:").join("\n");
    for (const label of ["CRM upload health", "Broad match and negative keywords", "Budget", "Landing page experience"]) {
      expect([label, empty.includes(label + ":")]).toEqual([label, true]);
    }
  });

  it("lists an auto-apply type the API can't name under Check by hand, even when 2.4 flags", () => {
    const row = sub("UNKNOWN");
    row.recommendationSubscription.resourceName = "customers/1234567890/recommendationSubscriptions/1";
    const { out } = runWith({ ...CLEAN, recommendation_subscription: [row, sub("CAMPAIGN_BUDGET")] });
    expect(verdictOf(out, "2.4")).toBe("Flag");
    const byHand = itemsUnder(summaryOf(out), "Check by hand:");
    expect(byHand.some((l) => /^Auto-applied recommendations: .*can't name/.test(l))).toBe(true);
  });

  it("lists a check that threw under Check by hand", () => {
    const { out } = runWith({ ...CLEAN, campaign: when([/ad_network_type/, [{}]], [/.*/, CLEAN.campaign]) });
    const byHand = itemsUnder(summaryOf(out), "Check by hand:");
    expect(byHand.some((l) => /^Search Partners and Display expansion: .*error/.test(l))).toBe(true);
  });

  it("rewords THEORY: the summary is a starting point, the skill writes the full theory", () => {
    const lines = runWith(CLEAN).out.split("\n").filter(Boolean);
    expect(lines[lines.length - 1]).toMatch(/^THEORY \| not checked in Script: the summary above is a starting point; .*google-ads-program-audit skill in Claude Code/);
  });

  it("describes SUMMARY then DETAILS in the header comment and SKILL.md", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    expect(script.slice(0, script.indexOf("*/"))).toMatch(/SUMMARY[\s\S]*Fix this first[\s\S]*DETAILS/);
    expect(readFileSync(SKILL_PATH, "utf8")).toMatch(/SUMMARY[\s\S]*Fix this first[\s\S]*DETAILS/);
  });
});

describe("plain wording per flag kind", () => {
  const SAMPLE = {
    name: "Sample Action", campaign: "Sample Campaign", last: "2026-10-05", ok: 40, total: 100,
    failed: 3, days: 4, type: "Use broad match keyword", count: 2, what: "keywords", by: "Google's recommendations",
    share: "80%", cost: "40.00 USD", term: "sample jobs", network: "Search Partners sites", country: "India",
    url: "https://example.com/", rate: "1%", restRate: "5%", conversions: "4",
    top: [{ adGroup: "Sample Ad Group", campaign: "Sample Campaign" }],
  };

  it("routes every flag through flag(result, kind, ...): 29 sites, no other flags.push", () => {
    const src = readFileSync(SCRIPT_PATH, "utf8");
    expect((src.match(/(?<!function )\bflag\(result, /g) || []).length).toBe(29);
    expect((src.match(/flags\.push\(/g) || []).length).toBe(1);
  });

  it("has a plain problem / do / if-it-works wording for every kind the script raises, and no unused kind", () => {
    const src = readFileSync(SCRIPT_PATH, "utf8");
    const raised = new Set([
      ...[...src.matchAll(/\bflag\(result, '(\w+)'/g)].map((m) => m[1]),
      ...[...src.matchAll(/judgeQuality\(result, rows, '\w+', '[^']+', '(\w+)'\)/g)].map((m) => m[1]),
    ]);
    const kinds = loadScript().plainKinds();
    expect(raised.size).toBeGreaterThanOrEqual(27);
    expect(Object.keys(kinds).sort()).toEqual([...raised].sort());
    for (const [kind, w] of Object.entries(kinds)) {
      for (const part of ["problem", "action", "works"]) {
        const text = w[part](SAMPLE);
        expect([kind, part, typeof text]).toEqual([kind, part, "string"]);
        expect([kind, part, /\.$/.test(text), /\(id |undefined|NaN|\[object/.test(text), ENUM_TOKEN.test(text)])
          .toEqual([kind, part, true, false, false]);
      }
      expect([kind, /^[a-z]/.test(w.action(SAMPLE)), /^[a-z]/.test(w.works(SAMPLE))]).toEqual([kind, true, true]);
    }
  });
});

describe("every Logs line fits in 90 characters", () => {
  it("wraps at spaces, continues 4 spaces deeper, and gives a long token its own line", () => {
    const { wrapLine } = loadScript();
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const wrapped = wrapLine("  Flag: " + words);
    expect(wrapped.length).toBeGreaterThan(2);
    for (const l of wrapped) expect(l.length).toBeLessThanOrEqual(LINE_WIDTH);
    for (const l of wrapped.slice(1)) expect(l.startsWith("      ") && !l.startsWith("       ")).toBe(true);
    expect(unwrap(wrapped)).toEqual(["  Flag: " + words]);

    const url = "https://example.com/" + "a".repeat(100);
    const withUrl = wrapLine("Note: see " + url + " now");
    expect(withUrl).toEqual(["Note: see", "    " + url, "    now"]);
  });

  it("never starts a continuation with a lone dash, so it can't read as a new bullet", () => {
    const { wrapLine } = loadScript();
    for (let pad = 0; pad < 40; pad++) {
      const line = "Fix this first: " + "x ".repeat(pad) + `'${DISCOVERY}' and more words to wrap the line well past ninety characters`;
      for (const l of wrapLine(line).slice(1)) expect(l).not.toMatch(/^ {4}- /);
    }
  });

  // Neon One's 2.9 evidence: one 230-character landing page URL ran off the Logs panel.
  const NEON_URL = "https://neonone.com/l/nonprofit-software-demo/{ignore}?utm_source={_source}&utm_medium={_medium}&utm_campaign={_campaign}&utm_content={_content}&matchtype={matchtype}&network={network}&device={device}&utm_term={_term}:";

  it("breaks a long URL at ? and & so no piece runs past 90, and the pieces join back exactly", () => {
    const { wrapLine } = loadScript();
    const lines = wrapLine("  Evidence: " + NEON_URL + " 95106.96 USD, 4581 clicks, 132 conversions.");
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(LINE_WIDTH);
    const pieces = lines.slice(1).map((l) => l.trim()).filter((l) => /^[?&]/.test(l));
    expect(pieces.length).toBeGreaterThan(1);
    expect(unwrap(lines).join("\n")).toBe("  Evidence: " + NEON_URL + " 95106.96 USD, 4581 clicks, 132 conversions.");
  });

  it("capitalizes a spelled-out acronym that starts a line or a bullet", () => {
    const { spellOutFirst } = loadScript();
    expect(spellOutFirst(["    - CRM upload health: look in Google Ads."], "CRM", "customer relationship management"))
      .toEqual(["    - Customer relationship management (CRM) upload health: look in Google Ads."]);
    expect(spellOutFirst(["Fix this first: no CRM results come back."], "CRM", "customer relationship management"))
      .toEqual(["Fix this first: no customer relationship management (CRM) results come back."]);
  });

  it("keeps every printed line at 90 characters or less, except a single unbreakable token", () => {
    for (const tables of [CLEAN, NEON_RUN, FULL, EMPTY]) {
      const lines = runWith(tables).raw.split("\n");
      const over = lines.filter((l) => l.length > LINE_WIDTH && /\S\s+\S/.test(l.trim()));
      expect(over).toEqual([]);
    }
    expect(runWith(FULL).raw.split("\n").some((l) => /^ {6}\S/.test(l))).toBe(true);
  });

  it("wrapping changes no text: the wrapped run joins back to the unwrapped run", () => {
    for (const tables of [CLEAN, NEON_RUN, FULL, EMPTY]) {
      expect(runWith(tables).out).toBe(runWith(tables, { wrap: false }).raw);
    }
  });
});

describe("feedback link", () => {
  const LINK = /^Did this help\? Tell me in two clicks: https:\/\/drakmarketing\.com\/tools\/google-ads-program-audit\/feedback\?v=\S+$/;

  it("is the last line of the SUMMARY, before DETAILS", () => {
    for (const tables of [CLEAN, NEON_RUN, EMPTY]) {
      const summary = summaryOf(runWith(tables).out).filter(Boolean);
      expect(summary[summary.length - 1]).toMatch(LINK);
    }
  });

  it("is built only from a string literal and SCRIPT_VERSION, and is the only URL in the code", () => {
    const src = readFileSync(SCRIPT_PATH, "utf8");
    expect(src).toMatch(/^const SCRIPT_VERSION = '[^']+';$/m);
    const def = src.split("\n").filter((l) => /\bFEEDBACK_URL =/.test(l));
    expect(def.length).toBe(1);
    expect(def[0]).toMatch(/^const FEEDBACK_URL = '[^']+\?v=' \+ SCRIPT_VERSION;$/);
    const urls = codeLines(src).filter(({ text }) => /https?:\/\//.test(text)).map(({ text }) => text.trim());
    expect(urls).toEqual([def[0]]);
    expect((src.match(/\bFEEDBACK_URL\b/g) || []).length).toBe(2);
  });

  it("prints byte-identical links for two different accounts", () => {
    const link = (tables) => runWith(tables).out.split("\n").find((l) => LINK.test(l));
    expect(link(CLEAN)).toBeTruthy();
    expect(link(FULL)).toBe(link(CLEAN));
    expect(link(EMPTY)).toBe(link(NEON_RUN));
    expect(link(FULL)).toBe(link(NEON_RUN));
  });
});

// ---------------------------------------------------------------- client run, 2026-12-17

describe("defects found on a client run (2026-12-17)", () => {
  // 2.2: a sparse import nobody bid on led the SUMMARY as stopped.
  const importsWith = (primary) => when(
    [/type IN/, [imported(31, "SQL Import", "UPLOAD_CLICKS", "customers/1234567890", primary)]],
    [/.*/, [conv(11, "Demo Request", "SUBMIT_LEAD_FORM"), conv(31, "SQL Import", "QUALIFIED_LEAD", "ONE_PER_CLICK", "WEBSITE", primary)]],
  );
  const customerWith = (weeks) => when(
    [/segments\.week/, weeks],
    [TOTALS, totalsOf(weeks)],
    [/auto_tagging_enabled/, [{ customer: { autoTaggingEnabled: true } }]],
    [/metrics\.cost_micros/, [{ metrics: { costMicros: String(2000e6) } }]],
  );
  const steady = [84, 77, 70, 63, 56].map((d) => weekly(31, "SQL Import", iso(d), 3));

  it("2.2 does not call a sparse import stopped: too few weeks to have a rate", () => {
    const sparse = [80, 45, 38].map((d) => weekly(31, "SQL Import", iso(d), 1));
    const { out } = runWith({ ...CLEAN, conversion_action: importsWith(false), customer: customerWith(sparse) });
    const b = block(out, "2.2");
    expect(b).not.toMatch(/Flag: .*stopped/);
    expect(b).toMatch(/Note: SQL Import \(id 31\) last recorded conversions in the week of .*only 3 week\(s\)/);
  });

  it("2.2 calls a steady non-bidding import stopped as reporting only, and the SUMMARY puts it last", () => {
    const { out } = runWith({
      ...CLEAN,
      conversion_action: importsWith(false),
      customer: customerWith(steady),
      campaign: when([/primary_status_reasons/, [budgetRow(21, "NB Search", { reasons: ["BUDGET_CONSTRAINED"] })]], [/.*/, CLEAN.campaign]),
    });
    expect(block(out, "2.2")).toMatch(/Flag: SQL Import \(id 31\) stopped.*not used for bidding/);
    const summary = summaryOf(out);
    expect(summary.find((l) => l.startsWith("Fix this first:"))).toMatch(/'NB Search' is limited by budget/);
    const also = itemsUnder(summary, "Also flagged:");
    expect(also[also.length - 1]).toMatch(/'SQL Import'.*reporting only/);
  });

  it("2.2 puts a steady import the bidder uses first when it stops", () => {
    const { out } = runWith({ ...CLEAN, conversion_action: importsWith(true), customer: customerWith(steady) });
    expect(block(out, "2.2")).toMatch(/Flag: SQL Import \(id 31\) stopped/);
    expect(summaryOf(out).find((l) => l.startsWith("Fix this first:"))).toMatch(/'SQL Import' stopped recording conversions/);
  });

  // 2.9: a page with real spend and 0 conversions got an OK.
  it("2.9 flags a page with a real share of spend and no conversions while other pages convert", () => {
    const { out } = runWith({ ...CLEAN, landing_page_view: [...CLEAN.landing_page_view, page("https://example.com/ai", 300, 200, 0)] });
    expect(verdictOf(out, "2.9")).toBe("Flag");
    expect(block(out, "2.9")).toMatch(/Flag: https:\/\/example\.com\/ai: 200\.00 USD \(17% of landing-page spend\), 300 clicks, 0 conversions/);
  });

  it("2.9 does not flag a small zero-conversion page", () => {
    const { out } = runWith({ ...CLEAN, landing_page_view: [...CLEAN.landing_page_view, page("https://example.com/tiny", 20, 20, 0)] });
    expect(verdictOf(out, "2.9")).toBe("OK");
  });

  // 2.10: paused campaigns' budgets were listed as evidence.
  it("2.10 judges no paused or removed campaign's budget, and names them once in a Note", () => {
    const paused = budgetRow(23, "Old Campaign", { reasons: ["BUDGET_CONSTRAINED"], budget: 400, cost: 300, conversions: 0 });
    paused.campaign.status = "PAUSED";
    const { out, queries } = runWith({
      ...CLEAN,
      campaign: when([/primary_status_reasons/, [budgetRow(21, "NB Search"), paused]], [/.*/, CLEAN.campaign]),
    });
    const b = block(out, "2.10");
    expect(verdictOf(out, "2.10")).toBe("OK");
    expect(b).not.toMatch(/(Flag|Evidence): Old Campaign/);
    expect(b).toMatch(/Note: .*paused or removed.*Old Campaign \(id 23\)/);
    expect(queries.find((q) => /primary_status_reasons/.test(q))).not.toMatch(/campaign\.status =/);
  });

  // 2.5: brand vs non-brand was "not checked", though 2.7 already reads brand from campaign names.
  it("2.5 splits keyword spend and conversions into brand-and-competitor and other campaigns, by name", () => {
    const { out } = runWith({
      ...CLEAN,
      keyword_view: when([/quality_info/, CLEAN.keyword_view], [/.*/, [
        kw(21, "NB Search", "MAXIMIZE_CONVERSIONS", "EXACT", 900, 3),
        kw(52, "Brand - Exact", "MAXIMIZE_CONVERSIONS", "EXACT", 100, 10),
      ]]),
    });
    const b = block(out, "2.5");
    expect(b).toMatch(/Evidence: By campaign name: brand and competitor campaigns 100\.00 USD, 10 conversions \(10\.00 USD each\); other campaigns 900\.00 USD, 3 conversions \(300\.00 USD each\)\./);
    expect(b).toMatch(/not checked in Script: .*brand/i);
  });

  // 2.6: Display spend was flagged while the same check said Display expansion is off everywhere.
  it("2.6 does not flag partner or Display spend when that setting is off now, and says so", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/ad_network_type/, [net(21, "NB Search", "CONTENT", 121, 0)]], [/.*/, CLEAN.campaign]),
    });
    const b = block(out, "2.6");
    expect(verdictOf(out, "2.6")).toBe("OK");
    expect(b).toMatch(/Evidence: NB Search \(id 21\) on CONTENT: 121\.00 USD, 0 conversions; the setting is off now, so this spend is from earlier in the window\./);
  });

  it("2.6 still flags when the settings read fails, since it can't tell the setting is off", () => {
    const { out } = runWith({
      ...CLEAN,
      campaign: when([/target_content_network/, new Error("boom")], [/ad_network_type/, [net(21, "NB Search", "CONTENT", 121, 0)]], [/.*/, CLEAN.campaign]),
    });
    expect(block(out, "2.6")).toMatch(/Flag: NB Search \(id 21\) on CONTENT/);
  });

  // 2.7: AI Max on all 6 brand campaigns was flagged by name; every AI Max term contained the brand.
  const aiTerm = (cid, text, cost, conversions = 0) => ({
    campaign: { id: String(cid) },
    searchTermView: { searchTerm: text },
    segments: { searchTermMatchSource: "AI_MAX_BROAD_MATCH" },
    metrics: { costMicros: String(cost * 1e6), conversions },
  });
  const brandKw = (cid, text) => ({ campaign: { id: String(cid) }, adGroupCriterion: { keyword: { text } } });
  const aiMaxBrand = (terms) => ({
    ...CLEAN,
    campaign: when([/enable_ai_max/, [camp(52, "Brand - Exact")]], [/.*/, CLEAN.campaign]),
    ad_group_criterion: when([/keyword\.text/, [brandKw(52, "acme"), brandKw(52, "acme dlp")]], [/.*/, []]),
    search_term_view: when([/search_term_match_source/, terms], [/.*/, CLEAN.search_term_view]),
  });

  it("2.7 does not flag AI Max on a brand campaign when its AI Max terms stay on the keywords' words", () => {
    const { out, queries } = runWith(aiMaxBrand([aiTerm(52, "acme support", 30), aiTerm(52, "acme pricing", 50, 2), aiTerm(21, "other campaign", 999)]));
    const b = block(out, "2.7");
    expect(verdictOf(out, "2.7")).toBe("OK");
    expect(b).toMatch(/Evidence: AI Max on Brand - Exact \(id 52\), a brand or competitor campaign by its name: 2 search terms, 80\.00 USD, 2 conversions; 0% of that spend on terms that share no word with its keywords\./);
    const q = queries.find((x) => /search_term_match_source/.test(x));
    expect(q).toMatch(/segments\.date BETWEEN/);
    expect(q).toMatch(/'AI_MAX_KEYWORDLESS', 'AI_MAX_BROAD_MATCH'/);
  });

  it("2.7 flags AI Max on a brand campaign when its AI Max terms leave the keywords' words, and names them", () => {
    const { out } = runWith(aiMaxBrand([aiTerm(52, "acme pricing", 20), aiTerm(52, "data loss prevention tools", 80)]));
    expect(verdictOf(out, "2.7")).toBe("Flag");
    expect(block(out, "2.7")).toMatch(/Flag: AI Max is on for Brand - Exact \(id 52\), a brand or competitor campaign by its name: 80% of its 100\.00 USD AI Max spend went to terms that share no word with its keywords, led by "data loss prevention tools"\./);
  });

  it("2.7 keeps the by-name flag when there are no AI Max terms to read", () => {
    const { out } = runWith(aiMaxBrand([]));
    expect(block(out, "2.7")).toMatch(/Flag: AI Max is on for Brand - Exact \(id 52\), a brand or competitor campaign by its name\./);
  });
});

describe("no generic advice in the SUMMARY (Mark, 2026-12-17)", () => {
  it("drops the offer-vs-page read and the brand split from Check by hand", () => {
    for (const tables of [CLEAN, FULL, NEON_RUN, EMPTY]) {
      const byHand = itemsUnder(summaryOf(runWith(tables).out), "Check by hand:").join("\n");
      expect(byHand).not.toMatch(/Brand vs non-brand|brand split/i);
      expect(byHand).not.toMatch(/search terms against the pages|^Offer: /m);
    }
  });

  it("drops the by-hand broad-match advice from 2.5", () => {
    expect(block(runWith(CLEAN).out, "2.5")).not.toMatch(/by hand/);
  });
});
