/**
 * Google Ads Program Audit: two-check DRAFT, read-only.
 *
 * Runs two checks from skills/google-ads-program-audit/SKILL.md inside the
 * account it is pasted into:
 *   2.1 What the bidder is trained on (Primary conversion actions)
 *   2.4 Auto-applied recommendations (subscriptions and the last 30 days of
 *       changes they made)
 *
 * It only reads. Every account call is a GAQL read through AdsApp.search,
 * plus AdsApp.currentAccount for the account name. Output goes to the Logs
 * panel only: no spreadsheet, email or outbound request.
 *
 * How to run: Tools, Bulk actions, Scripts, new script, paste, Preview.
 * Run it in a client account, not a manager account.
 *
 * Test: program-audit-draft.test.mjs next to this file scans it for any call
 * that could change the account and runs it against a fake account.
 */

const MICRO_CATEGORIES = [
  'PAGE_VIEW', 'ENGAGEMENT', 'OUTBOUND_CLICK', 'DOWNLOAD', 'SIGNUP',
  'GET_DIRECTIONS', 'CONTACT',
];
const BROAD_REACH_CHANNELS = ['PERFORMANCE_MAX', 'DISPLAY', 'DEMAND_GEN', 'DISCOVERY'];
// Counting every conversion per click is normal for sales, not for leads.
const MANY_PER_CLICK_OK = ['PURCHASE', 'STORE_SALE'];
// Auto-apply types that change targeting, bidding or spend.
const RISKY_SUBSCRIPTION = /KEYWORD|BROAD_MATCH|BUDGET|BID|CPA|ROAS|MAXIMIZE|OPT_IN|TARGET|UNKNOWN/;
const CHANGE_LOOKBACK_DAYS = 29; // change_event only covers the last 30 days
const CHANGE_LIMIT = 1000;

function main() {
  const account = AdsApp.currentAccount();
  Logger.log('Program Audit draft (read-only: nothing in this account changes)');
  Logger.log('Account: ' + account.getName() + ' (id ' + account.getCustomerId() + ')');
  Logger.log('');
  [checkBidderTraining(), checkAutoApply()].forEach(printResult);
}

// ------------------------------------------------------------------ 2.1

function checkBidderTraining() {
  const result = newResult('2.1', 'What the bidder is trained on');
  let actions;
  try {
    actions = readRows(
      'SELECT conversion_action.id, conversion_action.name, ' +
      'conversion_action.category, conversion_action.counting_type ' +
      'FROM conversion_action ' +
      "WHERE conversion_action.status = 'ENABLED' " +
      'AND conversion_action.primary_for_goal = TRUE'
    ).map(function (r) { return r.conversionAction; });
  } catch (e) {
    return cantTell(result, e, 'Goals, Conversions, Summary: read which actions are Primary.');
  }

  let goals = [];
  try {
    goals = readRows(
      'SELECT campaign.id, campaign.name, campaign.advertising_channel_type, ' +
      'campaign_conversion_goal.category, campaign_conversion_goal.origin ' +
      'FROM campaign_conversion_goal ' +
      "WHERE campaign.status = 'ENABLED' " +
      'AND campaign_conversion_goal.biddable = TRUE'
    );
  } catch (e) {
    result.notes.push('Per-campaign goals could not be read (' + errorText(e) +
      '). Look at each campaign\'s Goals setting in the UI.');
  }

  if (actions.length === 0) {
    result.flags.push('No enabled conversion action is Primary, so Smart Bidding has no target.');
  }

  actions.filter(function (a) { return MICRO_CATEGORIES.indexOf(a.category) >= 0; })
    .forEach(function (a) {
      result.flags.push('Primary micro or engagement action: ' + named(a) + ', category ' + a.category + '.');
    });

  goals.filter(function (g) {
    return BROAD_REACH_CHANNELS.indexOf(g.campaign.advertisingChannelType) >= 0 &&
      MICRO_CATEGORIES.indexOf(g.campaignConversionGoal.category) >= 0;
  }).forEach(function (g) {
    result.flags.push('Broad-reach campaign bids on a micro goal: ' + named(g.campaign) + ' (' +
      g.campaign.advertisingChannelType + ') bids on ' + g.campaignConversionGoal.category + '.');
  });

  actions.filter(function (a) {
    return a.countingType === 'MANY_PER_CLICK' && MANY_PER_CLICK_OK.indexOf(a.category) < 0;
  }).forEach(function (a) {
    result.flags.push('Primary action counts every conversion per click: ' + named(a) +
      ', category ' + a.category + '. A lead should count once.');
  });

  actions.filter(function (a) { return a.category === 'DEFAULT'; }).forEach(function (a) {
    result.notes.push('Category DEFAULT, read the name by hand: ' + named(a) + '.');
  });

  result.evidence.push(actions.length + ' Primary conversion action(s): ' +
    (actions.map(named).join('; ') || 'none') + '.');
  return finish(result, 'Make the deliberate action (demo request, contact sales, qualified lead) ' +
    'the only Primary on broad-reach campaigns; keep the rest Secondary.');
}

// ------------------------------------------------------------------ 2.4

function checkAutoApply() {
  const result = newResult('2.4', 'Auto-applied recommendations');
  let subs;
  try {
    subs = readRows(
      'SELECT recommendation_subscription.resource_name, recommendation_subscription.type, ' +
      'recommendation_subscription.status ' +
      'FROM recommendation_subscription ' +
      "WHERE recommendation_subscription.status = 'ENABLED'"
    ).map(function (r) { return subscriptionType(r.recommendationSubscription); });
  } catch (e) {
    return cantTell(result, e, 'Recommendations, Auto-apply: read which types are on.');
  }

  subs.forEach(function (type) {
    if (RISKY_SUBSCRIPTION.test(type)) {
      result.flags.push('Auto-apply is on for ' + type + ' (changes targeting, bidding or spend).');
    }
  });
  result.evidence.push(subs.length + ' enabled auto-apply subscription(s)' +
    (subs.length ? ': ' + subs.join(', ') : '') + '.');

  const end = isoDate(0);
  const start = isoDate(CHANGE_LOOKBACK_DAYS);
  try {
    const changes = readRows(
      'SELECT change_event.change_date_time, change_event.client_type, ' +
      'change_event.change_resource_type, change_event.resource_change_operation ' +
      'FROM change_event ' +
      "WHERE change_event.change_date_time >= '" + start + "' " +
      "AND change_event.change_date_time <= '" + end + "' " +
      "AND change_event.client_type IN ('GOOGLE_ADS_RECOMMENDATIONS', " +
      "'GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION', 'GOOGLE_ADS_AUTOMATED_RULE') " +
      'LIMIT ' + CHANGE_LIMIT
    ).map(function (r) { return r.changeEvent; });
    const counts = {};
    changes.forEach(function (c) {
      const key = c.clientType + ' on ' + c.changeResourceType;
      counts[key] = (counts[key] || 0) + 1;
    });
    Object.keys(counts).forEach(function (key) {
      result.flags.push('Changed by recommendations or rules, ' + start + ' to ' + end + ': ' +
        key + ', ' + counts[key] + ' change(s).');
    });
    result.evidence.push(changes.length + ' recommendation or rule change(s) since ' + start +
      (changes.length >= CHANGE_LIMIT ? ' (limit reached, there may be more)' : '') + '.');
  } catch (e) {
    result.notes.push('Change history could not be read (' + errorText(e) +
      '). Look at Change history in the UI, filtered to recommendations.');
  }
  return finish(result, 'Turn off auto-apply for anything that changes targeting, bidding or ' +
    'spend, and review those recommendations by hand.');
}

// ------------------------------------------------------------------ helpers

function readRows(query) {
  const rows = [];
  const it = AdsApp.search(query);
  while (it.hasNext()) rows.push(it.next());
  return rows;
}

function newResult(id, title) {
  return { id: id, title: title, verdict: null, flags: [], evidence: [], notes: [], fix: '' };
}

function finish(result, fix) {
  result.verdict = result.flags.length ? 'Flag' : 'OK';
  result.fix = result.flags.length ? fix : '';
  return result;
}

function cantTell(result, e, where) {
  result.verdict = "Can't tell";
  result.evidence.push('The read failed: ' + errorText(e) + '.');
  result.notes.push('Look in the UI instead: ' + where);
  return result;
}

function printResult(r) {
  Logger.log('CHECK ' + r.id + ' ' + r.title + ' | VERDICT: ' + r.verdict);
  r.flags.forEach(function (x) { Logger.log('  Flag: ' + x); });
  r.evidence.forEach(function (x) { Logger.log('  Evidence: ' + x); });
  r.notes.forEach(function (x) { Logger.log('  Note: ' + x); });
  if (r.fix) Logger.log('  Fix: ' + r.fix);
  Logger.log('');
}

/** "Name (id 123)": never an id on its own. */
function named(entity) {
  return entity.name + ' (id ' + String(entity.id) + ')';
}

/** Some subscription types read UNKNOWN; the resource name still carries the type. */
function subscriptionType(s) {
  if (s.type && s.type !== 'UNKNOWN') return s.type;
  const m = /recommendationSubscriptions\/([A-Z_]+)$/.exec(s.resourceName || '');
  return m ? m[1] : 'UNKNOWN';
}

function isoDate(daysAgo) {
  return new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
}

function errorText(e) {
  return String((e && e.message) || e);
}
