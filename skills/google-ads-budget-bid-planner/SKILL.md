---
name: google-ads-budget-bid-planner
description: "When the user wants to plan Google Ads budget or bid changes: where to add or cut budget, whether a campaign is limited by budget or by rank, what target CPA or target ROAS to set, how to reallocate spend between campaigns, or why a Maximize Conversions campaign is expensive and limited by budget. Use for a budget sanity check, a budget reallocation, an impression share gap review or a bid strategy target reset. Every add or cut states the marginal CPA of the last spend step over a 6+ week trend, never the average; lost impression share is split into budget and rank; platform targets are derived from incremental targets through a per-channel incrementality multiplier; a high-CPA, budget-limited campaign is tested for under-training against signal quality before anything is tightened or cut. Read-only: it ends in a plan, which google-ads-safe-changes applies."
metadata:
  version: 1.0.0
  author: Mark Harnett
  requires: "mcp-google-ads (read-only tools only; applying the plan uses google-ads-safe-changes)"
---

# Google Ads Budget and Bid Planner

A runnable procedure for deciding where the next budget dollar goes, where
the last one should come back from, and what bid target each campaign should
carry. It ends in a plan: a table of named campaigns, each with a verdict,
the old and new value, and the evidence for it.

Every check is a read-only call to the
[mcp-google-ads](https://github.com/mharnett/mcp-google-ads) server. Nothing
here changes the account. To apply the plan, use the `google-ads-safe-changes`
skill: write tools need `GOOGLE_ADS_MCP_WRITE=true` in the server
environment, budget and bid moves over 20% need a stated reason, and nothing
goes live without the user's yes.

## 1. The rules

These hold for every recommendation the plan makes.

1. **Budget follows the marginal dollar.** Every add or cut states the
   marginal CPA (cost per acquisition) of the last spend step: what the most
   recent increment of spend bought, read over a trend of at least 6 weeks.
   An account or campaign average CPA never justifies a move. The average
   includes the cheap conversions the campaign would win at any budget; the
   margin is what the next or last dollar buys.
2. **Never conclude from week-over-week alone.** Read at least 6 weekly
   points before calling anything a change. A one-week swing usually reverts
   to the mean.
3. **Split lost impression share into budget and rank.** They have different
   fixes. Budget-lost share is bought with money; rank-lost share is bought
   with bids, quality or relevance. More budget does nothing for a campaign
   that loses on rank.
4. **Plan on incremental cost, bid on platform cost.** Rank campaigns and
   allocate budget on incremental CPA. Set platform targets from incremental
   targets through a multiplier (3.7). An untested channel gets a prior with
   a range, never 1.0.
5. **High CPA plus limited by budget on Maximize Conversions or Maximize
   Conversion Value is a question, not a verdict.** Test under-training
   against signal quality (3.6) before tightening a target or cutting spend.
6. **Brand is planned separately.** Brand search should cost far less per
   conversion than non-brand, because the buyer already knows you. A low
   brand CPA is expected, not a win; what matters is how much of it is
   incremental.
7. **One change per campaign at a time, in steps.** Keep each budget or
   target step within the server's 20% ceiling unless the user gives a
   reason to go further, and read each step's effect over 6+ weeks before the
   next.

## 2. Before you start

- **Pin the account.** Call `google_ads_get_client_context`, or pass
  `customer_id` to every call, and say which account you are planning.
- **Pick the window.** At least 6 complete weeks, better 8 to 13, read
  weekly. Drop the current partial week.
- **Mind conversion lag.** `metrics.conversions` is credited to the click
  date, so the last week or two are understated until late conversions
  arrive. If the account's typical lag is longer than a few days, end the
  window that far back, or mark the recent weeks as immature and leave them
  out of the marginal read.
- **Keep history whole.** Include paused and removed campaigns when reading
  past spend. The report tools already do. In raw GAQL (Google Ads Query
  Language), never filter historical metrics on current status.
- **Split brand from non-brand** before judging any CPA, and plan them as
  separate pools.
- **Get the targets.** Ask for the target incremental CPA (or incremental
  ROAS) and any incrementality multipliers the user has, each with its
  source, date and range (3.7). If there are none, say so; the plan will use
  priors and flag them.

**Reading results.** Money is in micros (divide by 1,000,000). Impression
share fields are fractions from 0 to 1; the API reports a share below 10% as
0.0999. GAQL has no `OR`, so run a second query instead. A result returned
as `{ rows, truncated: true, ... }` is partial: narrow the query and re-run
before totalling anything.

## 3. Checks

Each check says what to run, how to read it and what it feeds into the plan.

### 3.1 Inventory: strategy, target, budget and status

**Run** `google_ads_get_campaign_diagnostics` for status reasons, budget and
bidding strategy in one call, then `google_ads_gaql_query` for the targets:

```sql
SELECT campaign.id, campaign.name, campaign.status,
       campaign.advertising_channel_type, campaign.bidding_strategy_type,
       campaign.bidding_strategy, campaign.primary_status_reasons,
       campaign.maximize_conversions.target_cpa_micros,
       campaign.maximize_conversion_value.target_roas,
       campaign.target_cpa.target_cpa_micros,
       campaign.target_roas.target_roas,
       campaign_budget.amount_micros, campaign_budget.explicitly_shared
FROM campaign
```

- **Read:** which campaigns are `BUDGET_CONSTRAINED`; which bid strategy and
  target each runs; which sit on a shared budget (`explicitly_shared`) or a
  portfolio strategy (`campaign.bidding_strategy` set).
- **Feeds the plan:** a shared budget moves every campaign on it, so plan it
  as one unit. A portfolio target is set on the strategy, not the campaign,
  and moves every campaign in the portfolio. Keep each current value: it is
  the `expected_old` when the plan is applied.

### 3.2 Weekly spend and conversion trend

**Run** (`google_ads_gaql_query`):

```sql
SELECT campaign.id, campaign.name, segments.week,
       metrics.cost_micros, metrics.conversions,
       metrics.conversions_value, metrics.clicks, metrics.impressions
FROM campaign
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND metrics.cost_micros > 0
```

Count only the deliberate action the campaign bids on. If the Conversions
column mixes several actions, add `segments.conversion_action_name` and
`metrics.conversions` in a second query and keep the deliberate ones.
`google_ads_list_conversion_actions` shows which actions exist and how they
are categorised.

- **Read:** a weekly series per campaign, with spend, conversions, CPA and
  conversion rate. Note any week the budget or target changed.
- **Feeds the plan:** the input to 3.3. A campaign with fewer than 6
  complete weeks of spend gets "Can't tell" for any budget move.

### 3.3 Marginal CPA of the last spend step

From the series in 3.2 (`google_ads_gaql_query`), find what the last step of
spend bought. Two ways, in order of preference:

1. **Across a budget step.** If the budget or target moved inside the
   window, compare the weeks before with the weeks after, at least 3 complete
   weeks each side, with no other change to the campaign in between.
2. **Across spend levels.** Otherwise sort the weeks by spend and compare the
   lower-spend half with the higher-spend half.

Then:

```
marginal CPA = (mean weekly cost, higher side − mean weekly cost, lower side)
             ÷ (mean weekly conversions, higher side − mean weekly conversions, lower side)
```

Worked example, with invented numbers. Lower-spend weeks average $2,000 and
20 conversions; higher-spend weeks average $3,000 and 24 conversions. The
average CPA of the higher weeks is $125, but the last $1,000 a week bought 4
conversions: a marginal CPA of $250. Plan on $250.

- **If the higher side bought no more conversions,** the marginal CPA is
  unbounded: the last step bought nothing. Say so plainly.
- **If either side has too few conversions to tell a step from noise** (as a
  rule of thumb, fewer than 10), report "Can't tell" and name what would
  settle it (more weeks, or a deliberate budget step).
- **Check that spend moved for budget reasons, not demand.** If the
  higher-spend weeks are also the weeks with more search volume, the
  marginal CPA reads too cheap. Compare the search impression share (3.4) of
  the two sides: spend up with share flat points to demand, not budget.
- **Convert to incremental:** marginal incremental CPA = marginal CPA ÷ the
  campaign's multiplier (3.7).

### 3.4 Lost impression share: budget or rank

**Run** (`google_ads_gaql_query`), Search campaigns:

```sql
SELECT campaign.id, campaign.name, segments.week,
       metrics.search_impression_share,
       metrics.search_budget_lost_impression_share,
       metrics.search_rank_lost_impression_share
FROM campaign
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND campaign.advertising_channel_type = 'SEARCH'
  AND metrics.impressions > 0
```

- **Budget-lost share is material and steady across the weeks:** budget is
  the binding constraint. More budget buys more of the same auctions, at
  roughly the marginal CPA from 3.3, which is the price to quote, never the
  average.
- **Rank-lost share dominates:** budget is not the constraint. The fix is the
  target, bid or quality (ad relevance, expected CTR, landing page). Raising
  the budget on a target-less Maximize Conversions campaign here mostly buys
  dearer clicks.
- **Both are low:** the campaign already wins most of its auctions. More
  budget has little to buy; growth needs new keywords or audiences, not
  money.
- **Value lost share at the margin.** An estimate of the conversions behind
  budget-lost share (lost impressions × CTR × conversion rate) is a ceiling,
  priced at the marginal CPA. Say it is a ceiling.

Performance Max, Display and Demand Gen do not report search impression share
the same way. For them, use `BUDGET_CONSTRAINED` in
`campaign.primary_status_reasons` (3.1) and the marginal read in 3.3.

### 3.5 What the bidder counts

Before trusting any CPA, confirm what the bidder optimises to.
**Run** `google_ads_list_conversion_actions`, then
`google_ads_gaql_query`:

```sql
SELECT conversion_action.name, conversion_action.category,
       conversion_action.primary_for_goal, conversion_action.status
FROM conversion_action
```

- **Red flag:** an engagement or micro-conversion (page view, scroll, video
  view, click to chat) counted as Primary on Performance Max, Display or
  Demand Gen. The bidder will buy the cheap signal, and every CPA in the plan
  measures the wrong thing.
- **Feeds the plan:** fix the signal before planning budget on that
  campaign. The `google-ads-program-audit` skill (its check 2.1) covers this
  in full.

### 3.6 High CPA and limited by budget on Maximize Conversions or Value

Applies to a campaign that is `BUDGET_CONSTRAINED` (3.1, or
`google_ads_get_campaign_diagnostics`), bids on Maximize Conversions or
Maximize Conversion Value (with or without a target), and runs a marginal
incremental CPA above target (or ROAS below it). Two explanations compete,
and the obvious fixes (tighten the target, cut the budget) can make the
first one worse.

**Hypothesis A, under-training.** The bidder sees too few conversions to
learn. Signs: a daily budget below the target CPA, so fewer than one
conversion a day at target; budget spread across many small campaigns;
frequent budget or target changes resetting learning.

- **Test:** raise the budget one step, or consolidate campaigns, and read
  the marginal CPA of that step over 6+ weeks. If a campaign experiment
  already runs on it, read that first: `google_ads_list_experiments` and
  `google_ads_get_experiment`.
- **Passes if** the marginal CPA of the new step comes in at or under
  target once the learning period is over.

**Hypothesis B, signal quality.** The bidder learns fine but from the wrong
traffic or the wrong outcome.

- **Test:** read where the money goes.
  `google_ads_search_term_report_by_conversion` shows spend on terms that
  never convert to the deliberate action; `google_ads_ad_performance` gives
  final URLs to compare conversion rates by landing page; 3.5 shows whether
  the counted conversion is the right one.
- **Passes if** irrelevant terms, a weak landing page or a wrong Primary
  action account for most of the excess cost.

Only once both are tested does tightening the target or cutting spend
become the recommendation. Write the verdict as "Test under-training",
"Fix signal" or, after both, "Tighten" or "Cut", with the evidence.

### 3.7 Incrementality multipliers and platform targets

Read each campaign's current target from 3.1 (`google_ads_gaql_query`), and
any holdout or experiment results the user has, including campaign
experiments in the account (`google_ads_list_experiments`).

**Definitions.**

- **Multiplier** = incremental conversions ÷ platform-reported conversions,
  set per channel and funnel stage (brand search, non-brand search,
  prospecting, remarketing), and recorded with its source, date and range.
- **Incremental CPA** = platform CPA ÷ multiplier.
- **Platform tCPA** = target incremental CPA × multiplier.
- **Platform tROAS** = target incremental ROAS ÷ multiplier.

Worked examples, with invented numbers:

| Campaign type | Target | Multiplier (range) | Platform target (range) |
|---|---|---|---|
| Non-brand search | incremental CPA $400 | 0.6 (0.5 to 0.7) | tCPA $240 ($200 to $280) |
| Brand search | incremental CPA $400 | 0.25 (untested prior) | tCPA $100 |
| Shopping or value-based | incremental ROAS 2.0 | 0.5 (0.4 to 0.6) | tROAS 4.0 (3.3 to 5.0) |

- **Untested channel:** use a prior for its campaign type, with a range,
  never 1.0 (which claims every platform conversion would not have happened
  otherwise). Remarketing sits low, because many of those buyers were coming
  anyway; prospecting sits higher. Brand stays low (0.25 is a reasonable
  starting prior) until tested. Label every prior "untested" in the plan.
- **Carry the range through.** Quote the platform target as a range from the
  multiplier's range. When the plan must pick one value, take the
  conservative end (the low multiplier: the lower tCPA, the higher tROAS)
  and say so.
- **Flag a stale multiplier for retest** when it is more than two quarters
  old, the channel's spend has moved more than 30% from the level it was
  tested at, or the targeting, bidding or conversion action has changed
  since.

### 3.8 Build the plan

Re-read each campaign's live budget and target with `google_ads_gaql_query`
(the 3.1 query, filtered to the campaigns in the plan) right before handing
off, so the values passed as `expected_old` are current. Then give each
campaign one verdict:

| Verdict | When |
|---|---|
| **Add** | Marginal incremental CPA below target and budget-lost share material |
| **Hold** | Marginal incremental CPA near target, or both lost shares low |
| **Cut** | Marginal incremental CPA above target, after 3.6 if it applies; cut the last step first |
| **Fix rank** | Rank-lost share dominates: target, bid or quality, not budget |
| **Fix signal** | 3.5 or 3.6 hypothesis B failed |
| **Test under-training** | 3.6 hypothesis A not yet tested |
| **Retarget** | Platform target out of line with 3.7 |
| **Can't tell** | Under 6 weeks, too few conversions, or no target; say what is missing |

- Move money from the highest marginal incremental CPA to the lowest, not
  from the highest average to the lowest.
- Each step stays within 20% of the current value unless the user gives a
  reason; the next step waits until this one has 6+ weeks of data.
- A budget raise on Maximize Conversions without a target spends more at a
  rising marginal CPA. Pair it with a target, or say why not.

## 4. Output

One table, one row per campaign, brand and non-brand grouped separately:

| Campaign | Strategy and target | Budget | Avg CPA (6+ wks) | Marginal CPA of last step | Multiplier (source, date, range) | Marginal incremental CPA | Budget-lost / rank-lost share | Verdict | Change (old → new) | Read the effect |
|---|---|---|---|---|---|---|---|---|---|---|
| Name (id 123) | Max Conv, tCPA $240 | $300/day | $125 | $250 | 0.6 (holdout, 2026-09, 0.5 to 0.7) | $417 | 4% / 31% | Fix rank | none | 6 weeks |

- Name every campaign, with the ID in parentheses after the name.
- Counts (conversions, clicks) are whole numbers; CPA, ROAS and shares keep
  their decimals.
- State the window, the conversion action counted and any weeks left out for
  conversion lag.
- Under the table, list every "Can't tell" with the data that would settle
  it, and every untested or stale multiplier.
- End with the order to apply the changes. Apply them through the
  `google-ads-safe-changes` skill, one campaign at a time, after the user's
  yes.
