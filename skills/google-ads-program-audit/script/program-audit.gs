/**
 * Google Ads Program Audit, read-only Google Ads Script.
 *
 * BEFORE YOU AUTHORIZE
 *   1. Name the script "Program Audit (read-only)" before you press
 *      Authorize, so the consent screen and your Scripts list say what it is.
 *   2. Google's consent screen will ask for full access:
 *      "See, edit, create, and delete your Google Ads accounts and data".
 *      Every Google Ads script gets that same scope, whatever its code does:
 *      Google offers no read-only scope for scripts. This code only reads.
 *      Read it below before you authorize.
 *   3. Run it in Preview only. Preview never applies changes to the account.
 *      Do not press Run and do not schedule it.
 *
 * What it does: runs the setup and asset checks of the google-ads-program-audit
 * skill (skills/google-ads-program-audit/SKILL.md) inside the account it is
 * pasted into, over the last 90 days, and prints one block per check to the
 * Logs panel:
 *   CHECK <id> <title> | VERDICT: OK / Flag / Can't tell
 *     Flag / Evidence / Note / Fix lines
 * Anything the account's data cannot answer is logged as
 * "not checked in Script: <reason>", never guessed.
 *
 * Every account call is a GAQL read through AdsApp.search, plus
 * AdsApp.currentAccount for the account name. Output goes to the Logs panel
 * only: no spreadsheet, email or outbound request.
 *
 * How to run: Tools, Bulk actions, Scripts, new script, paste, name it,
 * Authorize, Preview. Run it in a client account, not a manager account.
 *
 * Test: program-audit.test.mjs next to this file scans it for any call that
 * could change the account, runs it against a fake account, and checks every
 * query against the Google Ads API field list.
 */

const WINDOW_DAYS = 90;
// Conversion action types that import outcomes from a CRM or call system.
const IMPORT_TYPES = ['UPLOAD_CLICKS', 'UPLOAD_CALLS', 'SALESFORCE'];
const MICRO_CATEGORIES = [
  'PAGE_VIEW', 'ENGAGEMENT', 'OUTBOUND_CLICK', 'DOWNLOAD', 'SIGNUP',
  'GET_DIRECTIONS', 'CONTACT',
];
const BROAD_REACH_CHANNELS = ['PERFORMANCE_MAX', 'DISPLAY', 'DEMAND_GEN', 'DISCOVERY'];
// Counting every conversion per click is normal for sales, not for leads.
const MANY_PER_CLICK_OK = ['PURCHASE', 'STORE_SALE'];
// Auto-apply types that change targeting, bidding or spend.
const RISKY_SUBSCRIPTION = /KEYWORD|BROAD_MATCH|BUDGET|BID|CPA|ROAS|MAXIMIZE|OPT_IN|TARGET/;
const CHANGE_LOOKBACK_DAYS = 29; // change_event only covers the last 30 days
const CHANGE_LIMIT = 1000;
// Bid strategies that buy whatever is cheapest when match types are loose.
const LOOSE_BIDDERS = ['MANUAL_CPC', 'ENHANCED_CPC', 'TARGET_SPEND', 'MANUAL_CPM', 'MANUAL_CPV'];
const BROAD_SHARE_FLAG = 0.5;
const UNQUALIFIED_QUERY = /\b(jobs?|careers?|salary|salaries|hiring|internships?|resume|free|what is|what are|definition|meaning|course|courses|certification|tutorial|students?)\b/i;
const TOP_TERMS = 50;
const UPLOAD_SUCCESS_FLAG = 0.8;
const STOPPED_AFTER_DAYS = 21;
// Underscores and dashes count as separators: google_bofu_crm_competitor is a competitor campaign.
const BRAND_OR_COMPETITOR_NAME = /(^|[^a-z])(brand|branded|competitor|competitors|competition|conquest)([^a-z]|$)/i;
const QUALITY_SHARE_FLAG = 0.5;

function main() {
  const account = AdsApp.currentAccount();
  const ctx = {
    accountId: String(account.getCustomerId()).replace(/-/g, ''),
    currency: account.getCurrencyCode(),
    start: isoDate(WINDOW_DAYS),
    end: isoDate(1),
  };
  Logger.log('Program Audit (read-only: nothing in this account changes)');
  Logger.log('Account: ' + account.getName() + ' (id ' + account.getCustomerId() + ')');
  Logger.log('Window: ' + ctx.start + ' to ' + ctx.end + '. Spend includes paused and removed campaigns.');
  ctx.accountSpend = accountSpend(ctx);
  if (ctx.accountSpend === 0) {
    Logger.log('Note: nothing to judge: the account spent ' + money(0, ctx) + ' in the window, so ' +
      'checks that read spend, clicks or impressions say Can\'t tell, not OK.');
  }
  Logger.log('Note: not checked in Script: the brand vs non-brand split (the account does not ' +
    'mark which terms are your brand) and qualified CRM outcomes by campaign (they live in the CRM).');
  Logger.log('');
  [
    ['2.1', 'What the bidder is trained on', checkBidderTraining],
    ['2.2', 'Whether CRM outcomes reach the bidder', checkCrmImport],
    ['2.3', 'Whether CRM uploads are accepted', checkUploadHealth],
    ['2.4', 'Auto-applied recommendations', checkAutoApply],
    ['2.5', 'Broad match with few negatives', checkBroadMatch],
    ['2.6', 'Search Partners and Display expansion', checkNetworks],
    ['2.7', 'Performance Max and AI Max', checkPmaxAiMax],
    ['2.8', 'Location: presence or interest', checkLocation],
    ['2.9', 'Landing-page destinations', checkLandingPages],
    ['2.10', 'Budget, and limited by budget on Maximize Conversions', checkBudget],
    ['3.1', 'Offer', checkOffer],
    ['3.2', 'Message: expected CTR, not Ad Strength', checkMessage],
    ['3.3', 'Landing page', checkLandingPageQuality],
  ].forEach(function (c) {
    const result = newResult(c[0], c[1]);
    try {
      c[2](result, ctx);
      finish(result);
    } catch (e) {
      result.flags = [];
      result.fix = '';
      result.verdict = "Can't tell";
      result.notes.push('The check stopped on an error (' + errorText(e) + '). Read it by hand in the UI.');
    }
    printResult(result);
  });
  Logger.log('THEORY | not checked in Script: the theory of what to change next is a judgment ' +
    'across these checks. Paste this log into Claude with the google-ads-program-audit skill to write it.');
}

/** Total account spend in the window, or null when the read fails. */
function accountSpend(ctx) {
  try {
    return readRows('SELECT metrics.cost_micros FROM customer ' +
      "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "'")
      .reduce(function (sum, r) { return sum + num(r.metrics && r.metrics.costMicros); }, 0);
  } catch (e) {
    return null;
  }
}

// ------------------------------------------------------------------ 2.1

function checkBidderTraining(result, ctx) {
  const actionRows = read(result, 'Goals, Conversions, Summary: read which actions are Primary.',
    'SELECT conversion_action.id, conversion_action.name, conversion_action.category, ' +
    'conversion_action.origin, conversion_action.counting_type, conversion_action.primary_for_goal, ' +
    'conversion_action.type FROM conversion_action ' +
    "WHERE conversion_action.status = 'ENABLED'", true);
  if (!actionRows) return;
  const actions = actionRows.map(function (r) { return r.conversionAction; });
  const byId = {};
  actions.forEach(function (a) { byId[String(a.id)] = a; });
  const primary = actions.filter(function (a) { return a.primaryForGoal === true; });

  const usage = biddingUsage(result, primary, byId);
  ctx.biddingIds = usage ? Object.keys(usage.campaignsByAction) : primary.map(function (a) { return String(a.id); });
  const used = ctx.biddingIds.map(function (id) { return byId[id]; }).filter(Boolean);
  const micro = used.filter(isMicro);
  ctx.deliberateSignal = usage && usage.campaigns === 0 ? null : used.length > micro.length;
  const by = function (a) {
    return usage ? ', bid on by ' + usage.campaignsByAction[String(a.id)].join('; ') : '';
  };

  if (primary.length === 0) {
    result.flags.push('No enabled conversion action is Primary, so Smart Bidding has no target.');
  }
  micro.forEach(function (a) {
    result.flags.push('Micro or engagement action used for bidding: ' + named(a) + ', category ' +
      a.category + by(a) + '.');
  });
  used.filter(function (a) {
    return a.countingType === 'MANY_PER_CLICK' && MANY_PER_CLICK_OK.indexOf(a.category) < 0;
  }).forEach(function (a) {
    result.flags.push('Action used for bidding counts every conversion per click: ' + named(a) +
      ', category ' + a.category + by(a) + '. A lead should count once.');
  });
  if (usage) {
    primary.filter(function (a) { return !usage.campaignsByAction[String(a.id)]; }).forEach(function (a) {
      result.notes.push(named(a) + ' is Primary, but no campaign bids on it: its goal ' + a.category +
        ' / ' + a.origin + ' is not biddable and it is in no custom goal.');
    });
    usage.customGoals.forEach(function (g) { result.evidence.push('Custom goal ' + g + '.'); });
  }
  noteZeroBidActions(result, ctx, used);
  used.filter(function (a) { return a.category === 'DEFAULT'; }).forEach(function (a) {
    result.notes.push('Category DEFAULT, read the name by hand: ' + named(a) + '.');
  });
  result.evidence.push(primary.length + ' Primary conversion action(s): ' +
    (primary.map(named).join('; ') || 'none') + '.');
  result.evidence.push(used.length + ' action(s) used for bidding: ' + (used.map(named).join('; ') || 'none') + '.');
  result.fix = 'Make the deliberate action (demo request, contact sales, qualified lead) ' +
    'the only action broad-reach campaigns bid on; keep the rest Secondary or out of the goal.';
}

/**
 * Notes each action the bidder uses that recorded 0 conversions in the window. Imported actions
 * are left to 2.2. Skipped when the account spent nothing, and when the read fails (a missing
 * count is not a zero; the failed read is noted).
 */
function noteZeroBidActions(result, ctx, used) {
  if (ctx.accountSpend === 0) return;
  const own = used.filter(function (a) { return IMPORT_TYPES.indexOf(a.type) < 0; });
  if (!own.length) return;
  const totals = read(result, 'Goals, Conversions: conversions per action.',
    'SELECT segments.conversion_action, segments.conversion_action_name, metrics.conversions, ' +
    'metrics.all_conversions FROM customer ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "'");
  if (!totals) return;
  const converted = {};
  totals.forEach(function (r) {
    if (num(r.metrics.conversions) > 0) converted[idFromResource(r.segments.conversionAction)] = true;
  });
  own.filter(function (a) { return !converted[String(a.id)]; }).forEach(function (a) {
    result.notes.push(named(a) + ' is used for bidding but recorded 0 conversions in the window; ' +
      'remove it from bidding or fix its source.');
  });
}

function isMicro(a) {
  return MICRO_CATEGORIES.indexOf(a.category) >= 0;
}

/**
 * Which enabled campaigns bid on which action. A campaign on account goals bids on a Primary
 * action when the account goal for its category and origin is biddable; a campaign on its own
 * goals bids on its custom goal's actions, or on Primary actions in its biddable campaign goals.
 * Returns null (and notes it) when the goal settings cannot be read.
 */
function biddingUsage(result, primary, byId) {
  const where = 'Goals, Conversions, Summary, and each campaign\'s Goals setting.';
  const campaigns = read(result, where,
    'SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign ' +
    "WHERE campaign.status = 'ENABLED'");
  const accountGoals = read(result, where,
    'SELECT customer_conversion_goal.category, customer_conversion_goal.origin, ' +
    'customer_conversion_goal.biddable FROM customer_conversion_goal');
  const configs = read(result, where,
    'SELECT conversion_goal_campaign_config.campaign, conversion_goal_campaign_config.goal_config_level, ' +
    'conversion_goal_campaign_config.custom_conversion_goal FROM conversion_goal_campaign_config');
  const customs = read(result, where,
    'SELECT custom_conversion_goal.id, custom_conversion_goal.name, ' +
    'custom_conversion_goal.conversion_actions FROM custom_conversion_goal');
  const campaignGoals = read(result, where,
    'SELECT campaign.id, campaign_conversion_goal.category, campaign_conversion_goal.origin ' +
    'FROM campaign_conversion_goal ' +
    "WHERE campaign.status = 'ENABLED' AND campaign_conversion_goal.biddable = TRUE");
  if (!campaigns || !accountGoals || !configs || !customs || !campaignGoals) {
    result.notes.push('Goal settings could not be read in full, so every Primary action is treated as bid on.');
    return null;
  }
  const key = function (category, origin) { return category + '~' + origin; };
  const accountBiddable = {};
  accountGoals.forEach(function (r) {
    if (r.customerConversionGoal.biddable === true) {
      accountBiddable[key(r.customerConversionGoal.category, r.customerConversionGoal.origin)] = true;
    }
  });
  const configOf = {};
  configs.forEach(function (r) { configOf[idFromResource(r.conversionGoalCampaignConfig.campaign)] = r.conversionGoalCampaignConfig; });
  const customOf = {};
  customs.forEach(function (r) { customOf[String(r.customConversionGoal.id)] = r.customConversionGoal; });
  const campaignBiddable = {};
  campaignGoals.forEach(function (r) {
    const id = String(r.campaign.id);
    (campaignBiddable[id] = campaignBiddable[id] || {})[key(r.campaignConversionGoal.category, r.campaignConversionGoal.origin)] = true;
  });

  const campaignsByAction = {};
  const customGoals = {};
  const use = function (actionId, campaign) {
    if (!byId[actionId]) return;
    const list = campaignsByAction[actionId] || (campaignsByAction[actionId] = []);
    const label = named(campaign) + ' (' + campaign.advertisingChannelType + ')';
    if (list.indexOf(label) < 0) list.push(label);
  };
  campaigns.forEach(function (r) {
    const c = r.campaign;
    const config = configOf[String(c.id)] || {};
    const custom = config.goalConfigLevel === 'CAMPAIGN' && config.customConversionGoal ?
      customOf[idFromResource(config.customConversionGoal)] : null;
    if (custom) {
      const g = customGoals[named(custom)] || (customGoals[named(custom)] = { campaigns: [], actions: (custom.conversionActions || [])
        .map(function (res) { const a = byId[idFromResource(res)]; return a ? named(a) : 'an action not enabled'; }) });
      g.campaigns.push(named(c));
      (custom.conversionActions || []).forEach(function (res) { use(idFromResource(res), c); });
      return;
    }
    const biddable = config.goalConfigLevel === 'CAMPAIGN' ? (campaignBiddable[String(c.id)] || {}) : accountBiddable;
    primary.forEach(function (a) {
      if (biddable[key(a.category, a.origin)]) use(String(a.id), c);
    });
  });
  return {
    campaigns: campaigns.length,
    campaignsByAction: campaignsByAction,
    customGoals: Object.keys(customGoals).map(function (k) {
      return k + ' on ' + customGoals[k].campaigns.join('; ') + ', actions: ' + customGoals[k].actions.join('; ');
    }),
  };
}

// ------------------------------------------------------------------ 2.2

function checkCrmImport(result, ctx) {
  const rows = read(result, 'Goals, Conversions, Summary: look for imported (Import) actions.',
    'SELECT conversion_action.id, conversion_action.name, conversion_action.type, ' +
    'conversion_action.primary_for_goal, conversion_action.owner_customer ' +
    'FROM conversion_action ' +
    "WHERE conversion_action.status = 'ENABLED' " +
    'AND conversion_action.type IN (' + IMPORT_TYPES.map(function (t) { return "'" + t + "'"; }).join(', ') + ')', true);
  if (!rows) return;
  const imported = rows.map(function (r) { return r.conversionAction; });
  ctx.imported = imported;
  const bidding = ctx.biddingIds || imported.filter(function (a) { return a.primaryForGoal; })
    .map(function (a) { return String(a.id); });
  const isBid = function (a) { return bidding.indexOf(String(a.id)) >= 0; };
  const elsewhere = function (a) {
    const owner = String(a.ownerCustomer || '').replace(/^customers\//, '');
    return owner && owner !== ctx.accountId ? owner : '';
  };

  if (imported.length === 0) {
    result.flags.push('No imported CRM conversion action, so the bidder cannot tell a qualified ' +
      'lead from a form fill.');
  }
  const byOwner = {};
  imported.forEach(function (a) {
    if (elsewhere(a)) (byOwner[elsewhere(a)] = byOwner[elsewhere(a)] || []).push(named(a));
  });
  Object.keys(byOwner).forEach(function (owner) {
    result.notes.push('Imported actions owned by another account (id ' + owner + '), usually a manager, ' +
      'read here: ' + byOwner[owner].join('; ') + '. Their uploads and upload health live there.');
  });
  result.evidence.push(imported.length + ' imported action(s): ' + (imported.map(function (a) {
    return named(a) + ' ' + a.type + (isBid(a) ? ', used for bidding' : ', not used for bidding');
  }).join('; ') || 'none') + '.');

  const weeks = read(result, 'Goals, Conversions: weekly counts per action.',
    'SELECT segments.conversion_action, segments.conversion_action_name, segments.week, ' +
    'metrics.all_conversions ' +
    'FROM customer ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    'AND metrics.all_conversions > 0');
  const totals = read(result, 'Goals, Conversions: conversions per action.',
    'SELECT segments.conversion_action, segments.conversion_action_name, metrics.conversions, ' +
    'metrics.all_conversions FROM customer ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "'");
  if (totals && imported.length) {
    // Read in this account, so manager-owned imports count too.
    const sum = {};
    totals.forEach(function (r) {
      const id = idFromResource(r.segments.conversionAction);
      const t = sum[id] || (sum[id] = { conversions: 0, all: 0 });
      t.conversions += num(r.metrics.conversions);
      t.all += num(r.metrics.allConversions);
    });
    const of = function (a) { return sum[String(a.id)] || { conversions: 0, all: 0 }; };
    const bid = imported.filter(isBid);
    bid.forEach(function (a) {
      if (of(a).conversions > 0) {
        result.evidence.push(named(a) + ': ' + round(of(a).conversions) + ' conversions in the window, used for bidding.');
      } else {
        result.notes.push(named(a) + ' is used for bidding but recorded 0 conversions in the window; ' +
          'remove it from bidding or fix its source.');
      }
    });
    imported.filter(function (a) { return !isBid(a) && of(a).all === 0; }).forEach(function (a) {
      result.notes.push(named(a) + ' recorded 0 conversions in the window.');
    });
    if (bid.length && bid.every(function (a) { return of(a).conversions === 0; })) {
      result.flags.push('Every imported action the bidder uses recorded 0 conversions in the window: ' +
        'nothing from the CRM reaches the bidder.');
    }
  }
  if (weeks && imported.length) {
    const lastWeek = {};
    weeks.forEach(function (r) {
      const id = idFromResource(r.segments.conversionAction);
      if (!lastWeek[id] || r.segments.week > lastWeek[id]) lastWeek[id] = r.segments.week;
    });
    const stoppedBefore = isoDate(STOPPED_AFTER_DAYS + 1);
    imported.forEach(function (a) {
      const last = lastWeek[String(a.id)];
      if (last && last < stoppedBefore) {
        result.flags.push(named(a) + ' stopped: its last conversions are in the week of ' + last + '.');
      }
    });
  }

  const tagging = read(result, 'Admin, Account settings, Auto-tagging.',
    'SELECT customer.auto_tagging_enabled FROM customer');
  if (tagging && tagging.length) {
    const autoTagging = (tagging[0].customer || {}).autoTaggingEnabled;
    if (autoTagging === false) {
      result.flags.push('Auto-tagging is off, so there is no click ID to match a CRM record back to.');
    } else if (autoTagging === true) {
      result.evidence.push('Auto-tagging is on.');
    } else {
      result.notes.push('Auto-tagging did not come back. Look in the UI instead: Admin, Account settings, Auto-tagging.');
    }
  }
  result.notes.push('not checked in Script: whether the imported stage is a qualified one, and the ' +
    "CRM's own qualified count by campaign. Both live in the CRM.");
  result.fix = imported.length === 0 ?
    'Import the first qualified CRM stage as a conversion. Keep it Secondary until it ' +
    'has enough monthly volume to learn from, then make it the Primary.' :
    'Fix the pipeline for the imported actions above (see 2.3 for rejected uploads), and turn ' +
    'auto-tagging on if it is off.';
}

// ------------------------------------------------------------------ 2.3

function checkUploadHealth(result, ctx) {
  const where = 'Goals, Conversions, Uploads: read each upload\'s diagnostics.';
  const rows = read(result, where,
    'SELECT offline_conversion_upload_conversion_action_summary.conversion_action_id, ' +
    'offline_conversion_upload_conversion_action_summary.conversion_action_name, ' +
    'offline_conversion_upload_conversion_action_summary.client, ' +
    'offline_conversion_upload_conversion_action_summary.status, ' +
    'offline_conversion_upload_conversion_action_summary.successful_event_count, ' +
    'offline_conversion_upload_conversion_action_summary.total_event_count, ' +
    'offline_conversion_upload_conversion_action_summary.pending_event_count, ' +
    'offline_conversion_upload_conversion_action_summary.last_upload_date_time, ' +
    'offline_conversion_upload_conversion_action_summary.alerts ' +
    'FROM offline_conversion_upload_conversion_action_summary', true);
  if (!rows) return;
  const primaryIds = ctx.biddingIds || [];
  const summaries = rows.map(function (r) { return r.offlineConversionUploadConversionActionSummary; });

  if (summaries.length === 0) {
    if ((ctx.imported || []).length) {
      result.unknown = true;
      result.evidence.push('No upload summary in Google\'s recent window, but 2.2 found imported actions.');
      result.notes.push('Either nothing was uploaded recently or a manager account owns the actions ' +
        '(see 2.2). Look in the UI instead: ' + where);
    } else {
      result.nothing = 'no uploads and no imported action (see 2.2)';
    }
    return;
  }

  summaries.forEach(function (s) {
    const name = s.conversionActionName + ' (id ' + String(s.conversionActionId) + ')';
    const ok = num(s.successfulEventCount);
    const total = num(s.totalEventCount);
    const pending = num(s.pendingEventCount);
    const primary = primaryIds.indexOf(String(s.conversionActionId)) >= 0;
    const alerts = (s.alerts || []).slice().sort(function (a, b) {
      return num(b.errorPercentage) - num(a.errorPercentage);
    });
    const errors = alerts.map(function (a) { return errorName(a.error); });
    const duplicateOnly = errors.length > 0 && errors.every(function (e) { return /DUPLICATE|ALREADY_EXISTS/.test(e); });
    const primaryNote = primary ? ' The bidder uses it, so it sees fewer conversions than happened and bids down.' : '';

    result.evidence.push(name + ': ' + ok + ' of ' + total + ' accepted, status ' + s.status +
      ', last upload ' + (s.lastUploadDateTime || 'unknown') + ', ' + pending + ' pending.');
    if (s.status === 'NEEDS_ATTENTION' && !duplicateOnly) {
      result.flags.push(name + ' is graded NEEDS_ATTENTION' + (errors.length ? ', top error ' + errors[0] +
        ' (' + pct(alerts[0].errorPercentage) + ')' : '') + '.' + primaryNote);
    } else if (s.status === 'NEEDS_ATTENTION') {
      result.notes.push(name + ' only has duplicate errors (' + errors.join(', ') + '): usually a re-sending pipeline, harmless.');
    }
    if (s.status === 'NO_RECENT_UPLOAD') {
      result.flags.push(name + ' is graded NO_RECENT_UPLOAD: last upload ' +
        (s.lastUploadDateTime || 'unknown') + '.' + primaryNote);
    }
    if (total > 0 && ok / total < UPLOAD_SUCCESS_FLAG && !duplicateOnly) {
      result.flags.push(name + ': only ' + ok + ' of ' + total + ' uploaded events accepted (' +
        pct(ok / total) + ').' + primaryNote);
    }
    if (total > 0 && pending / total > 0.2) {
      result.notes.push(name + ': ' + pending + ' events still pending, so the latest days will rise.');
    }
  });

  const daily = read(result, where,
    'SELECT offline_conversion_upload_conversion_action_summary.conversion_action_id, ' +
    'offline_conversion_upload_conversion_action_summary.conversion_action_name, ' +
    'offline_conversion_upload_conversion_action_summary.daily_summaries ' +
    'FROM offline_conversion_upload_conversion_action_summary');
  (daily || []).forEach(function (r) {
    const s = r.offlineConversionUploadConversionActionSummary;
    const days = s.dailySummaries || [];
    const failedDays = days.filter(function (d) { return num(d.failedCount) > 0; }).length;
    if (days.length && failedDays / days.length > 0.5) {
      result.flags.push(s.conversionActionName + ' (id ' + String(s.conversionActionId) + ') failed on ' +
        failedDays + ' of ' + days.length + ' days.');
    }
  });
  result.fix = 'Fix the top error first. Click-ID errors trace back to auto-tagging and tracking (2.9); ' +
    'too-old clicks mean upload more often. Keep the imported action Secondary until the success rate holds.';
}

// ------------------------------------------------------------------ 2.4

function checkAutoApply(result) {
  const rows = read(result, 'Recommendations, Auto-apply: read which types are on.',
    'SELECT recommendation_subscription.resource_name, recommendation_subscription.type, ' +
    'recommendation_subscription.status ' +
    'FROM recommendation_subscription ' +
    "WHERE recommendation_subscription.status = 'ENABLED'", true);
  if (!rows) return;
  const subs = rows.filter(function (r) { return r.recommendationSubscription.status === 'ENABLED'; })
    .map(function (r) { return subscriptionType(r.recommendationSubscription); });
  subs.forEach(function (type) {
    if (type === 'UNKNOWN') {
      result.unknown = true;
      result.notes.push("An auto-apply type Google's API can't name in this version is on; check " +
        'Recommendations, Auto-apply in the UI.');
    } else if (RISKY_SUBSCRIPTION.test(type)) {
      result.flags.push('Auto-apply is on for ' + type + ' (changes targeting, bidding or spend).');
    }
  });
  result.evidence.push(subs.length + ' enabled auto-apply subscription(s)' +
    (subs.length ? ': ' + subs.join(', ') : '') + '.');

  const end = isoDate(0);
  const start = isoDate(CHANGE_LOOKBACK_DAYS);
  const changes = read(result, 'Change history, filtered to recommendations.',
    'SELECT change_event.change_date_time, change_event.client_type, ' +
    'change_event.change_resource_type, change_event.resource_change_operation ' +
    'FROM change_event ' +
    "WHERE change_event.change_date_time >= '" + start + "' " +
    "AND change_event.change_date_time <= '" + end + "' " +
    "AND change_event.client_type IN ('GOOGLE_ADS_RECOMMENDATIONS', " +
    "'GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION', 'GOOGLE_ADS_AUTOMATED_RULE') " +
    'LIMIT ' + CHANGE_LIMIT);
  if (changes) {
    const counts = {};
    changes.forEach(function (r) {
      const key = r.changeEvent.clientType + ' on ' + r.changeEvent.changeResourceType;
      counts[key] = (counts[key] || 0) + 1;
    });
    Object.keys(counts).forEach(function (key) {
      result.flags.push('Changed by recommendations or rules, ' + start + ' to ' + end + ': ' +
        key + ', ' + counts[key] + ' change(s).');
    });
    result.evidence.push(changes.length + ' recommendation or rule change(s) since ' + start +
      (changes.length >= CHANGE_LIMIT ? ' (limit reached, there may be more)' : '') + '.');
  }
  result.fix = 'Turn off auto-apply for anything that changes targeting, bidding or ' +
    'spend, and review those recommendations by hand.';
}

// ------------------------------------------------------------------ 2.5

function checkBroadMatch(result, ctx) {
  const kws = read(result, 'Keywords, segmented by match type.',
    'SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, ' +
    'ad_group_criterion.keyword.match_type, metrics.cost_micros, metrics.conversions ' +
    'FROM keyword_view ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    'AND metrics.cost_micros > 0');
  if (kws) {
    const byCampaign = {};
    let total = 0;
    let broad = 0;
    kws.forEach(function (r) {
      const id = String(r.campaign.id);
      const c = byCampaign[id] || (byCampaign[id] = { campaign: r.campaign, total: 0, broad: 0 });
      const cost = num(r.metrics.costMicros);
      c.total += cost;
      total += cost;
      if (r.adGroupCriterion.keyword.matchType === 'BROAD') {
        c.broad += cost;
        broad += cost;
      }
    });
    Object.keys(byCampaign).forEach(function (id) {
      const c = byCampaign[id];
      if (!c.total || c.broad / c.total <= BROAD_SHARE_FLAG) return;
      const loose = LOOSE_BIDDERS.indexOf(c.campaign.biddingStrategyType) >= 0;
      if (loose || ctx.deliberateSignal === false) {
        result.flags.push(named(c.campaign) + ': ' + pct(c.broad / c.total) + ' of keyword spend on broad match, ' +
          (loose ? 'bidding ' + c.campaign.biddingStrategyType
            : 'while the bidder is trained on no deliberate Primary action (2.1)') + '.');
      }
    });
    if (total === 0) result.nothing = 'no keyword spend';
    else result.evidence.push('Broad match: ' + pct(broad / total) + ' of ' + money(total, ctx) + ' keyword spend.');
  }

  const search = read(result, 'Campaigns, filtered to Search.',
    'SELECT campaign.id, campaign.name FROM campaign ' +
    "WHERE campaign.status = 'ENABLED' AND campaign.advertising_channel_type = 'SEARCH'");
  const campaignNeg = read(result, 'Keywords, Negative keywords.',
    'SELECT campaign.id, campaign_criterion.criterion_id FROM campaign_criterion ' +
    "WHERE campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD' " +
    "AND campaign.status = 'ENABLED'");
  const adGroupNeg = read(result, 'Keywords, Negative keywords.',
    'SELECT campaign.id, ad_group_criterion.criterion_id FROM ad_group_criterion ' +
    "WHERE ad_group_criterion.negative = TRUE AND ad_group_criterion.type = 'KEYWORD' " +
    "AND campaign.status = 'ENABLED'");
  const lists = read(result, 'Tools, Shared library, Negative keyword lists.',
    'SELECT campaign.id, shared_set.id, shared_set.name, shared_set.member_count ' +
    'FROM campaign_shared_set ' +
    "WHERE campaign_shared_set.status = 'ENABLED' AND shared_set.type = 'NEGATIVE_KEYWORDS' " +
    "AND campaign.status = 'ENABLED'");
  if (search && campaignNeg && adGroupNeg && lists) {
    const covered = {};
    campaignNeg.concat(adGroupNeg, lists).forEach(function (r) { covered[String(r.campaign.id)] = true; });
    search.forEach(function (r) {
      if (!covered[String(r.campaign.id)]) {
        result.flags.push(named(r.campaign) + ' has no negative keywords: no campaign or ad group ' +
          'negatives and no shared list.');
      }
    });
    const names = {};
    lists.forEach(function (r) { names[String(r.sharedSet.id)] = named(r.sharedSet) + ', ' + num(r.sharedSet.memberCount) + ' terms'; });
    result.evidence.push(search.length + ' enabled Search campaign(s). Shared negative lists: ' +
      (Object.keys(names).map(function (k) { return names[k]; }).join('; ') || 'none') + '.');
  }

  const terms = read(result, 'Insights and reports, Search terms.',
    'SELECT search_term_view.search_term, campaign.id, campaign.name, metrics.cost_micros, ' +
    'metrics.conversions FROM search_term_view ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    'AND metrics.cost_micros > 0 ORDER BY metrics.cost_micros DESC LIMIT ' + TOP_TERMS);
  if (terms) {
    terms.filter(function (r) { return UNQUALIFIED_QUERY.test(r.searchTermView.searchTerm); })
      .forEach(function (r) {
        result.flags.push('Top-spend query looks unqualified: "' + r.searchTermView.searchTerm + '" in ' +
          named(r.campaign) + ', ' + money(r.metrics.costMicros, ctx) + ', ' +
          round(r.metrics.conversions) + ' conversions.');
      });
    result.evidence.push('Read the top ' + terms.length + ' search terms by spend.');
  }
  result.notes.push('not checked in Script: the brand vs non-brand split. The account does not mark ' +
    'which terms are your brand, so read the broad-match share on non-brand campaigns by hand.');
  result.fix = 'Move to phrase and exact until the bidder has a deliberate signal with volume, build ' +
    'a shared negative list from the search terms, and read search terms weekly.';
}

// ------------------------------------------------------------------ 2.6

function checkNetworks(result, ctx) {
  const partners = read(result, 'Campaign settings, Networks.',
    'SELECT campaign.id, campaign.name FROM campaign ' +
    "WHERE campaign.status = 'ENABLED' AND campaign.advertising_channel_type = 'SEARCH' " +
    'AND campaign.network_settings.target_partner_search_network = TRUE');
  const display = read(result, 'Campaign settings, Networks.',
    'SELECT campaign.id, campaign.name FROM campaign ' +
    "WHERE campaign.status = 'ENABLED' AND campaign.advertising_channel_type = 'SEARCH' " +
    'AND campaign.network_settings.target_content_network = TRUE');
  if (partners) {
    result.evidence.push('Search Partners on: ' + (partners.map(function (r) { return named(r.campaign); }).join('; ') || 'none') + '.');
  }
  if (display) {
    result.evidence.push('Display expansion on: ' + (display.map(function (r) { return named(r.campaign); }).join('; ') || 'none') + '.');
  }
  const spend = read(result, 'Campaigns, segmented by Network (with search partners).',
    'SELECT campaign.id, campaign.name, segments.ad_network_type, metrics.cost_micros, ' +
    'metrics.conversions FROM campaign ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    "AND campaign.advertising_channel_type = 'SEARCH' " +
    "AND segments.ad_network_type IN ('SEARCH_PARTNERS', 'CONTENT') " +
    'AND metrics.cost_micros > 0');
  if (spend) {
    spend.forEach(function (r) {
      const line = named(r.campaign) + ' on ' + r.segments.adNetworkType + ': ' +
        money(r.metrics.costMicros, ctx) + ', ' + round(r.metrics.conversions) + ' conversions';
      if (num(r.metrics.conversions) === 0) result.flags.push(line + '.');
      else result.evidence.push(line + '.');
    });
  }
  const searchSpend = read(result, 'Campaigns, filtered to Search.',
    'SELECT campaign.id, metrics.cost_micros FROM campaign ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    "AND campaign.advertising_channel_type = 'SEARCH' AND metrics.cost_micros > 0");
  if (searchSpend && !searchSpend.length) result.nothing = 'no Search spend';
  result.notes.push('Platform conversions stand in for qualified ones here; the CRM has the qualified count.');
  result.fix = 'Turn off Search Partners and Display expansion on non-brand Search until Google Search itself is working.';
}

// ------------------------------------------------------------------ 2.7

function checkPmaxAiMax(result, ctx) {
  const pmax = read(result, 'Campaigns, filtered to Performance Max.',
    'SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, metrics.cost_micros, ' +
    'metrics.conversions FROM campaign ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    "AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND metrics.cost_micros > 0");
  if (pmax) {
    pmax.forEach(function (r) {
      const line = named(r.campaign) + ' (Performance Max, ' + r.campaign.biddingStrategyType + ') spent ' +
        money(r.metrics.costMicros, ctx) + ' for ' + round(r.metrics.conversions) + ' conversions';
      if (ctx.deliberateSignal === false) {
        result.flags.push(line + ', before the account has a deliberate Primary conversion (2.1).');
      } else {
        result.evidence.push(line + '.');
      }
    });
    if (!pmax.length) result.evidence.push('No Performance Max spend.');
  }

  const aiMax = read(result, 'Search campaign settings, AI Max.',
    'SELECT campaign.id, campaign.name FROM campaign ' +
    "WHERE campaign.status = 'ENABLED' AND campaign.ai_max_setting.enable_ai_max = TRUE");
  if (aiMax) {
    aiMax.forEach(function (r) {
      if (BRAND_OR_COMPETITOR_NAME.test(r.campaign.name)) {
        result.flags.push('AI Max is on for ' + named(r.campaign) + ', a brand or competitor campaign by its name.');
      } else {
        result.evidence.push('AI Max is on for ' + named(r.campaign) + '.');
      }
    });
    if (aiMax.length) {
      result.notes.push('Brand and competitor campaigns are read from the campaign name; check the AI Max campaigns listed are neither.');
    }
  }

  if (pmax && aiMax && !pmax.length && !aiMax.length) {
    result.nothing = 'no Performance Max spend and no AI Max campaign';
  }
  const finals = landingPages(result, ctx);
  const expanded = read(result, 'Landing pages, Expanded landing pages.',
    'SELECT expanded_landing_page_view.expanded_final_url, metrics.clicks, metrics.cost_micros, ' +
    'metrics.conversions FROM expanded_landing_page_view ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' AND metrics.clicks > 0 " +
    'ORDER BY metrics.cost_micros DESC LIMIT 200');
  if (expanded && finals) {
    const known = {};
    finals.forEach(function (r) { known[bareUrl(r.landingPageView.unexpandedFinalUrl)] = true; });
    const unchosen = {};
    expanded.forEach(function (r) {
      const url = bareUrl(r.expandedLandingPageView.expandedFinalUrl);
      if (!known[url]) unchosen[url] = (unchosen[url] || 0) + num(r.metrics.costMicros);
    });
    Object.keys(unchosen).slice(0, 5).forEach(function (url) {
      result.notes.push('Destination that is not any final URL (final URL expansion?), read by hand: ' +
        url + ', ' + money(unchosen[url], ctx) + '.');
    });
  }
  result.fix = 'Hold Performance Max until the conversion signal is real; test AI Max only as an ' +
    'experiment arm with a weekly search-term review; exclude brand from Performance Max when brand Search exists.';
}

// ------------------------------------------------------------------ 2.8

function checkLocation(result, ctx) {
  const interest = read(result, 'Campaign settings, Locations, Location options.',
    'SELECT campaign.id, campaign.name FROM campaign ' +
    "WHERE campaign.status = 'ENABLED' " +
    "AND campaign.geo_target_type_setting.positive_geo_target_type = 'PRESENCE_OR_INTEREST'", true);
  if (interest) {
    interest.forEach(function (r) {
      result.flags.push(named(r.campaign) + ' targets people searching about the locations, not only people in them (presence or interest).');
    });
  }
  const geo = read(result, 'Insights and reports, Where your users were.',
    'SELECT geographic_view.country_criterion_id, metrics.cost_micros, metrics.conversions ' +
    'FROM geographic_view ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    "AND geographic_view.location_type = 'AREA_OF_INTEREST' AND metrics.cost_micros > 0");
  if (geo) {
    const byCountry = {};
    geo.forEach(function (r) {
      const id = String(r.geographicView.countryCriterionId);
      const c = byCountry[id] || (byCountry[id] = { cost: 0, conversions: 0 });
      c.cost += num(r.metrics.costMicros);
      c.conversions += num(r.metrics.conversions);
    });
    const ids = Object.keys(byCountry);
    const names = {};
    if (ids.length) {
      const consts = read(result, 'the country list in Locations.',
        'SELECT geo_target_constant.id, geo_target_constant.name FROM geo_target_constant ' +
        'WHERE geo_target_constant.id IN (' + ids.join(', ') + ')') || [];
      consts.forEach(function (r) { names[String(r.geoTargetConstant.id)] = r.geoTargetConstant.name; });
    }
    let total = 0;
    ids.forEach(function (id) {
      const c = byCountry[id];
      total += c.cost;
      const label = (names[id] || 'Country') + ' (id ' + id + ')';
      if (c.conversions === 0) {
        result.flags.push('Interest-only spend with no conversions: ' + label + ', ' + money(c.cost, ctx) + '.');
      } else {
        result.evidence.push('Interest-only spend: ' + label + ', ' + money(c.cost, ctx) + ', ' + round(c.conversions) + ' conversions.');
      }
    });
    result.evidence.push('Spend from people interested in, not in, the locations: ' + money(total, ctx) + '.');
  }
  if (ctx.accountSpend === 0) result.nothing = 'no account spend';
  result.notes.push('not checked in Script: CRM leads from countries you do not sell to. Your sales ' +
    'territory and lead countries live in the CRM.');
  result.fix = 'Switch to presence only (people in, or regularly in, the targeted locations).';
}

// ------------------------------------------------------------------ 2.9

function checkLandingPages(result, ctx) {
  const pages = landingPages(result, ctx);
  if (pages && !pages.length) result.nothing = 'no landing-page clicks';
  if (pages) {
    let total = 0;
    pages.forEach(function (r) { total += num(r.metrics.costMicros); });
    pages.slice(0, 5).forEach(function (r) {
      result.evidence.push(r.landingPageView.unexpandedFinalUrl + ': ' + money(r.metrics.costMicros, ctx) +
        ', ' + num(r.metrics.clicks) + ' clicks, ' + round(r.metrics.conversions) + ' conversions.');
    });
    if (pages.length > 1 && total > 0) {
      const top = pages[0];
      const share = num(top.metrics.costMicros) / total;
      const rest = pages.slice(1);
      const restClicks = rest.reduce(function (s, r) { return s + num(r.metrics.clicks); }, 0);
      const restConv = rest.reduce(function (s, r) { return s + num(r.metrics.conversions); }, 0);
      const topRate = num(top.metrics.conversions) / Math.max(1, num(top.metrics.clicks));
      const restRate = restConv / Math.max(1, restClicks);
      if (share >= 0.5 && restRate > 0 && topRate < restRate / 2) {
        result.flags.push(top.landingPageView.unexpandedFinalUrl + ' takes ' + pct(share) + ' of spend at a ' +
          pct(topRate) + ' conversion rate, against ' + pct(restRate) + ' on the other pages.');
      }
    }
  }

  const account = read(result, 'Admin, Account settings, Tracking.',
    'SELECT customer.tracking_url_template, customer.final_url_suffix FROM customer');
  if (account && account.length) {
    const c = account[0].customer || {};
    if (c.trackingUrlTemplate && c.trackingUrlTemplate.indexOf('{lpurl') < 0) {
      result.flags.push('The account tracking template does not contain {lpurl}: ' + c.trackingUrlTemplate + '.');
    }
    result.evidence.push('Account tracking template: ' + (c.trackingUrlTemplate || 'none') +
      '; final URL suffix: ' + (c.finalUrlSuffix || 'none') + '.');
  }
  const campaigns = read(result, 'Campaign settings, Campaign URL options.',
    'SELECT campaign.id, campaign.name, campaign.tracking_url_template, campaign.final_url_suffix ' +
    "FROM campaign WHERE campaign.status = 'ENABLED'");
  (campaigns || []).forEach(function (r) {
    const t = r.campaign.trackingUrlTemplate;
    if (t && t.indexOf('{lpurl') < 0) {
      result.flags.push(named(r.campaign) + ': tracking template does not contain {lpurl}: ' + t + '.');
    }
    if (t || r.campaign.finalUrlSuffix) {
      result.evidence.push(named(r.campaign) + ': tracking template ' + (t || 'none') + '; final URL suffix ' +
        (r.campaign.finalUrlSuffix || 'none') + '.');
    }
  });
  result.notes.push('not checked in Script: whether redirects on the site keep the click ID, and ' +
    'whether each query lands on the page that answers it. Both need the page loaded, which this ' +
    'read-only script does not do.');
  result.fix = 'Send each intent to the page that answers it, with the form on that page.';
}

// ------------------------------------------------------------------ 2.10

function checkBudget(result, ctx) {
  const rows = read(result, 'Campaigns, Status column and Budget.',
    'SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, ' +
    'campaign.primary_status_reasons, campaign_budget.amount_micros, ' +
    'metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share, ' +
    'metrics.cost_micros, metrics.conversions FROM campaign ' +
    "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
    "AND campaign.advertising_channel_type = 'SEARCH' " +
    "AND campaign.bidding_strategy_type IN ('MAXIMIZE_CONVERSIONS', 'TARGET_CPA') " +
    'AND metrics.cost_micros > 0', true);
  if (!rows) return;
  rows.forEach(function (r) {
    const budget = num(r.campaignBudget && r.campaignBudget.amountMicros);
    const cost = num(r.metrics.costMicros);
    const conversions = num(r.metrics.conversions);
    const cpa = conversions ? cost / conversions : null;
    const reasons = r.campaign.primaryStatusReasons || [];
    const summary = 'daily budget ' + money(budget, ctx) + ', cost per conversion ' +
      (cpa === null ? 'n/a (no conversions)' : money(cpa, ctx)) + ', lost to budget ' +
      share(r.metrics.searchBudgetLostImpressionShare) + ', lost to rank ' +
      share(r.metrics.searchRankLostImpressionShare);
    if (reasons.indexOf('BUDGET_CONSTRAINED') >= 0) {
      result.flags.push(named(r.campaign) + ' is limited by budget: ' + summary + '.');
    } else if (cpa !== null && budget > 0 && budget < cpa) {
      result.flags.push(named(r.campaign) + ': ' + summary + '. The bidder sees under one conversion a day.');
    } else {
      result.evidence.push(named(r.campaign) + ' (' + r.campaign.biddingStrategyType + '): ' + summary + '.');
    }
  });
  if (!rows.length) result.nothing = 'no Search spend on Maximize Conversions or Target CPA';
  result.notes.push('Before any budget change, read the cost per conversion of the last spend step ' +
    'over 6+ weeks (higher- against lower-spend weeks), not this 90-day average.');
  result.fix = 'Test under-training against signal quality before cutting: raise the budget or ' +
    'consolidate, and audit search terms (2.5) and landing pages (2.9) before tightening targets.';
}

// ------------------------------------------------------------------ 3.x

function checkOffer(result) {
  result.unknown = true;
  result.notes.push('not checked in Script: whether each offer fits the query is a human read of ' +
    'the top queries (2.5) against the pages they land on (2.9).');
}

function checkMessage(result, ctx) {
  const rows = qualityRows(result, ctx);
  if (!rows) return;
  judgeQuality(result, rows, 'searchPredictedCtr', 'expected CTR');
  result.notes.push('Ad Strength is not used: it scores asset variety, not performance.');
  result.notes.push('not checked in Script: whether the copy names the buyer, the problem or a ' +
    'qualifier. That is a read of the ads themselves.');
  result.fix = 'Rewrite the ad groups carrying the most below-average impressions first, with the ' +
    'qualifier and the offer in the headlines.';
}

function checkLandingPageQuality(result, ctx) {
  const rows = qualityRows(result, ctx);
  if (!rows) return;
  judgeQuality(result, rows, 'postClickQualityScore', 'landing page experience');
  result.notes.push('not checked in Script: whether the page headline repeats the ad promise and how ' +
    'long the form is. Reading the page needs it loaded, which this read-only script does not do.');
  result.fix = 'Fix the page with the most spend and the worst conversion rate first (see 2.9).';
}

// ------------------------------------------------------------------ shared reads

function landingPages(result, ctx) {
  if (!ctx.landingPages) {
    ctx.landingPages = read(result, 'Landing pages.',
      'SELECT landing_page_view.unexpanded_final_url, metrics.clicks, metrics.cost_micros, ' +
      'metrics.conversions FROM landing_page_view ' +
      "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' AND metrics.clicks > 0 " +
      'ORDER BY metrics.cost_micros DESC LIMIT 200');
  }
  return ctx.landingPages;
}

function qualityRows(result, ctx) {
  if (!ctx.quality) {
    ctx.quality = read(result, 'Keywords, with the Quality Score columns.',
      'SELECT ad_group.id, ad_group.name, campaign.id, campaign.name, ' +
      'ad_group_criterion.quality_info.search_predicted_ctr, ' +
      'ad_group_criterion.quality_info.creative_quality_score, ' +
      'ad_group_criterion.quality_info.post_click_quality_score, metrics.impressions ' +
      'FROM keyword_view ' +
      "WHERE segments.date BETWEEN '" + ctx.start + "' AND '" + ctx.end + "' " +
      'AND metrics.impressions > 0', true);
  } else {
    result.reads++;
  }
  return ctx.quality;
}

/**
 * Report the below-average share on all campaigns and without brand and competitor campaigns
 * (by name), which rate below average by nature; judge on the second.
 */
function judgeQuality(result, rows, field, label) {
  const all = belowAverageShare(rows, field);
  const core = belowAverageShare(rows.filter(function (r) {
    return !BRAND_OR_COMPETITOR_NAME.test((r.campaign && r.campaign.name) || '');
  }), field);
  const ratio = function (s) { return (s.known ? pct(s.below / s.known) : 'n/a') + ' of ' + s.known; };
  result.evidence.push('Impressions with below-average ' + label + ', all campaigns: ' + ratio(all) +
    ' rated impressions; excluding brand and competitor campaigns (by name): ' + ratio(core) + '.');
  if (!all.known) {
    result.nothing = 'no impressions with a ' + label + ' rating';
  } else if (!core.known) {
    result.nothing = 'no rated impressions outside brand and competitor campaigns';
  } else if (core.below / core.known > QUALITY_SHARE_FLAG) {
    result.flags.push(pct(core.below / core.known) + ' of impressions outside brand and competitor campaigns ' +
      'are on keywords with below-average ' + label + '. Most below-average impressions: ' + core.top.join('; ') + '.');
  }
}

/** Impression-weighted share of rated impressions that are BELOW_AVERAGE on one quality field. */
function belowAverageShare(rows, field) {
  let known = 0;
  let below = 0;
  const byAdGroup = {};
  rows.forEach(function (r) {
    const q = (r.adGroupCriterion && r.adGroupCriterion.qualityInfo) || {};
    const bucket = q[field];
    const impressions = num(r.metrics.impressions);
    if (!bucket || bucket === 'UNKNOWN' || bucket === 'UNSPECIFIED') return;
    known += impressions;
    if (bucket === 'BELOW_AVERAGE') {
      below += impressions;
      const key = String(r.adGroup.id);
      const a = byAdGroup[key] || (byAdGroup[key] = { label: named(r.adGroup) + ' in ' + named(r.campaign), n: 0 });
      a.n += impressions;
    }
  });
  const top = Object.keys(byAdGroup).map(function (k) { return byAdGroup[k]; })
    .sort(function (a, b) { return b.n - a.n; }).slice(0, 3)
    .map(function (a) { return a.label + ', ' + a.n + ' impressions'; });
  return { known: known, below: below, top: top };
}

// ------------------------------------------------------------------ helpers

function readRows(query) {
  const rows = [];
  const it = AdsApp.search(query);
  while (it.hasNext()) rows.push(it.next());
  return rows;
}

/**
 * Run one read. On failure, note where to look in the UI and return null.
 * A failed `required` read makes the check Can't tell unless it already flagged.
 */
function read(result, where, query, required) {
  result.reads++;
  try {
    return readRows(query);
  } catch (e) {
    result.failed++;
    if (required) {
      result.unknown = true;
      result.evidence.push('The read failed: ' + errorText(e) + '.');
    }
    result.notes.push((required ? '' : 'A read failed (' + errorText(e) + '). ') + 'Look in the UI instead: ' + where);
    return null;
  }
}

function newResult(id, title) {
  return { id: id, title: title, verdict: null, flags: [], evidence: [], notes: [], fix: '',
    reads: 0, failed: 0, unknown: false, nothing: '' };
}

function finish(result) {
  if (result.flags.length) {
    result.verdict = 'Flag';
  } else if (result.unknown || (result.reads > 0 && result.failed === result.reads)) {
    result.verdict = "Can't tell";
    result.fix = '';
  } else if (result.nothing) {
    // Zero spend, rows or impressions is not a pass.
    result.verdict = "Can't tell";
    result.evidence.push('nothing to judge: ' + result.nothing + ' in the window.');
    result.fix = '';
  } else {
    result.verdict = 'OK';
    result.fix = '';
  }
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

/** The error enum name inside an upload alert (a one-of object). */
function errorName(error) {
  const keys = Object.keys(error || {});
  return keys.length ? String(error[keys[0]]) : 'unknown error';
}

function idFromResource(resourceName) {
  return String(resourceName || '').split('/').pop();
}

/** Compare URLs without query, fragment, {ValueTrack} path segments, host case or trailing slash. */
function bareUrl(url) {
  let u = String(url || '').split('#')[0].split('?')[0].replace(/\/\{[^}]*\}/g, '').replace(/\/+$/, '');
  const m = /^([a-z]+:\/\/[^/]+)(.*)$/i.exec(u);
  if (m) u = m[1].toLowerCase() + m[2];
  return u;
}

function num(x) {
  const n = Number(x);
  return isFinite(n) ? n : 0;
}

function round(x) {
  return String(Math.round(num(x)));
}

function money(micros, ctx) {
  return (num(micros) / 1e6).toFixed(2) + ' ' + ctx.currency;
}

function pct(x) {
  return Math.round(num(x) * 100) + '%';
}

/** Impression share metrics report anything under 10% as 0.0999. */
function share(x) {
  if (x === undefined || x === null) return 'n/a';
  return num(x) === 0.0999 ? 'under 10%' : pct(x);
}

function isoDate(daysAgo) {
  return new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
}

function errorText(e) {
  return String((e && e.message) || e);
}
