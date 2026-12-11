---
name: google-ads-search-term-triage
description: "When the user wants to review a Google Ads search terms report, find wasted spend, mine negative keywords from search terms, find search terms to add as keywords, or asks 'which search terms should we block or scale'. Use for a search query report (SQR) review, a wasted-spend or leakage check, or negative keyword mining. Reads 6+ weeks of search terms, splits brand from non-brand, counts only deliberate-action conversions, sets a spend floor from the target cost per conversion, checks every proposed negative against converting terms and existing keywords, and ends in a reviewable keep / scale / block list. Every step is a read-only call to the mcp-google-ads server; changes go through the google-ads-safe-changes skill."
metadata:
  version: 1.0.0
  author: Mark Harnett
  requires: "mcp-google-ads (read-only tools only; write mode not needed)"
---

# Google Ads Search Term Triage

A repeatable review of what people actually searched before they clicked.
It produces one list, sorted into keep, scale and block, that a person reads
and approves before anything changes.

Three ways a search term review goes wrong, and what this skill does instead:

- **Judging on too little data.** A term with two clicks and no conversion
  has told you nothing yet. Every performance verdict here needs a 6+ week
  window and spend above a floor set from the target cost per conversion.
- **Counting the wrong conversions.** A term that drives newsletter signups
  or page views looks cheap. Only deliberate actions (a demo request, a
  contact-sales form, a qualified lead, a purchase) count toward a verdict.
- **Mixing brand into the averages.** Brand searches convert cheaply because
  the buyer already knows you. A low brand cost per conversion is expected,
  not a win, and it says nothing about whether the ads caused the sale.
  Brand terms get their own section and are never scaled on cost.

Every step is a read-only call to the
[mcp-google-ads](https://github.com/mharnett/mcp-google-ads) server. Nothing
here changes the account. Approved changes are made by following the
`google-ads-safe-changes` skill (section 6).

## 1. Before you start

Get these from the user, or say which one is missing. Don't guess them.

- **The account.** Call `google_ads_get_client_context`, or pass
  `customer_id` to every call, and say which account you are reviewing.
- **The window.** At least 6 full weeks; 90 days is better for low-volume
  accounts. End it a conversion lag before today (a week for form fills,
  longer for imported CRM stages), or recent terms look like they never
  convert. A term that swung in one week is noise until a longer trend says
  otherwise.
- **Brand terms.** The brand name, product names, common misspellings and
  the domain. These split every row into brand or non-brand.
- **Competitor terms**, if the account bids on them. They are judged as
  non-brand but listed on their own, because a competitor term with no
  conversions is a strategy question as much as a cost one.
- **The target cost per conversion** for each campaign, or one for the
  account. If the user works to an incremental target, convert it first:
  platform target = incremental target x the channel's incrementality
  multiplier (incremental conversions divided by platform-reported ones).
  With no target at all, stop and ask; the spend floor depends on it.
- **What the user sells and to whom**, in a sentence. Relevance calls
  ("is a student searching this a buyer?") need it.

Keep history whole. Search terms from paused and removed campaigns, ad
groups and keywords are part of the evidence. The report tools return them;
in raw GAQL never filter historical metrics on current status.

Money comes back in micros: divide by 1,000,000. Enum fields come back as
numbers, so filter on enum names in the WHERE clause.

## 2. Pull the data

### 2.1 Pick the deliberate conversion actions

List every conversion action with `google_ads_list_conversion_actions`, then
read category, Primary status and counting with `google_ads_gaql_query`:

```sql
SELECT conversion_action.name, conversion_action.category,
       conversion_action.primary_for_goal, conversion_action.counting_type,
       conversion_action.status
FROM conversion_action
```

Leave status unfiltered: an action removed last month still has conversions
in the window. Write down the deliberate actions by name and confirm the
list with the user. Category is often left at DEFAULT, so read the names.
Page views, scrolls, video plays, outbound clicks, content downloads and
newsletter signups are not deliberate actions here, even when they are
Primary.

### 2.2 Search terms with cost

Call `google_ads_search_term_report` for the window. Each row is one search
term in one ad group, with campaign and ad group names, the term's status,
impressions, clicks and cost.

- If the result says `truncated: true`, it is partial. Re-run per campaign
  (`campaign_ids`) or over shorter date ranges and combine, or the totals
  are understated.
- The term status says whether it is already a keyword (`ADDED`), already
  blocked (`EXCLUDED`), both, or neither. Terms already added or blocked
  are reported, not re-proposed.
- The report covers Search and Shopping campaigns. Performance Max terms
  are not in it; see 2.6.
- Google hides low-volume terms from the report for privacy, so the rows do
  not add up to campaign cost. Say how much spend the report accounts for.

### 2.3 Deliberate conversions per term

Call `google_ads_search_term_report_by_conversion` for the same window and
the same campaign split. Keep only rows whose conversion action is on the
deliberate list from 2.1. For a Primary action read `conversions`; for a
Secondary one (an imported CRM stage kept out of bidding, say) read
`all_conversions`, because `conversions` counts Primary actions only.

Join the result to 2.2 on campaign, ad group and search term. Take cost,
clicks and impressions from 2.2, and only conversion counts from here. A
term with no row here has zero deliberate conversions.

### 2.4 Matched keyword and weekly spread

The matched keyword and match type tell you where a negative or a new
keyword belongs. Read them with `google_ads_gaql_query`:

```sql
SELECT campaign.name, ad_group.name, search_term_view.search_term,
       segments.keyword.info.text, segments.keyword.info.match_type,
       segments.search_term_match_type, metrics.cost_micros, metrics.clicks
FROM search_term_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND metrics.cost_micros > 0
```

For each scale candidate (section 3), check that its conversions are spread
across weeks rather than one burst:

```sql
SELECT search_term_view.search_term, segments.week,
       segments.conversion_action_name, metrics.all_conversions
FROM search_term_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND search_term_view.search_term = '<term>'
```

### 2.5 Existing keywords and negatives

A proposed negative must not block a keyword you bid on, and a proposed
keyword may already exist paused. Read both with `google_ads_gaql_query`,
every status:

```sql
SELECT campaign.name, ad_group.name, ad_group_criterion.keyword.text,
       ad_group_criterion.keyword.match_type, ad_group_criterion.status,
       ad_group_criterion.negative
FROM ad_group_criterion
WHERE ad_group_criterion.type = 'KEYWORD'
  AND ad_group_criterion.status IN ('ENABLED', 'PAUSED', 'REMOVED')
```

```sql
SELECT campaign.name, campaign_criterion.keyword.text,
       campaign_criterion.keyword.match_type
FROM campaign_criterion
WHERE campaign_criterion.negative = TRUE
  AND campaign_criterion.type = 'KEYWORD'
```

```sql
SELECT shared_set.name, shared_criterion.keyword.text,
       shared_criterion.keyword.match_type
FROM shared_criterion
WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
```

```sql
SELECT campaign.name, shared_set.name
FROM campaign_shared_set
WHERE campaign_shared_set.status = 'ENABLED'
  AND shared_set.type = 'NEGATIVE_KEYWORDS'
```

Without the `campaign_shared_set.status` filter, lists that were unlinked
come back looking attached.

### 2.6 Performance Max

Performance Max search terms are not in `search_term_view`. Read the
categories with `google_ads_search_term_insights`, one campaign at a time,
and drill into a category with `google_ads_search_term_insight_terms`.
These give volume, not cost per term, so Performance Max terms can only be
blocked on relevance (3.4), never on cost. Brand categories here belong in
the brand section (3.1).

## 3. Sort every term

Work the rules in order. The first one that applies decides the term. Each
verdict carries the reason in one line, with the numbers.

**Spend floor.** Floor = 1 x the target cost per conversion of the term's
campaign, as cost in the window. It is the spend at which a term converting
at target would have produced one deliberate conversion. Below it, cost
alone proves nothing.

**3.1 Brand terms.** Any term containing a brand term goes here and nowhere
else.

- In a brand campaign: **keep**. Brand cost per conversion is never a reason
  to scale. Whether brand spend is worth it is an incrementality question
  (would these buyers have arrived through organic results anyway?), so list
  the brand totals under "Brand: incrementality questions" and stop there.
- In a non-brand campaign: **block from that campaign** when a brand
  campaign exists to catch it, so brand traffic stops flattering non-brand
  numbers. Phrase match, at campaign level or on a shared list linked only
  to non-brand campaigns.
- Brand plus a qualifier that means an existing customer or a job seeker
  ("login", "support", "careers"): usually **block** in every campaign,
  on relevance. Confirm with the user; some brands want support traffic.

**3.2 Already handled.** Status `ADDED` or `EXCLUDED` (2.2), or the exact
text already a keyword in any status (2.5): report it, propose nothing.

**3.3 Scale.** Non-brand, deliberate conversions of 2 or more, cost per
deliberate conversion at or below target, and conversions in at least 2
different weeks (2.4). Propose it as its own keyword (exact or phrase) in
the ad group it matched, so it gets its own bid and its own ad. If it
already converts on an exact keyword, it is already scaled: keep.

**3.4 Block on relevance.** The term's meaning shows it is not a buyer: job
seekers, students and course work, "free" or "open source" when the user
sells neither, a different product that shares a word, a place the user
does not sell to. This does not need the spend floor, because it is not a
judgment on cost. It must come from a term actually in the report, never
from a list of industry or competitor words with no data behind it.

**3.5 Block on cost.** Non-brand, relevant-looking, zero deliberate
conversions, and cost at 2 x the floor or more. At that spend a term truly
converting at target would show zero conversions about one time in seven,
so a zero is real evidence. A term with conversions but a cost per
conversion above twice target is **watch**, not block: name it and let the
bidder or a bid change deal with it.

**3.6 Watch.** Zero deliberate conversions with cost between the floor and
2 x the floor. Keep it running; it gets a verdict at the next review.

**3.7 Keep.** Everything else: below the floor, or converting near target.

## 4. Check every proposed negative

A negative blocks every query its words match, not just the one you read.
For each proposed block, before it reaches the list:

- **Converting-term conflict.** Match the negative text and match type
  against every term in the window from `google_ads_search_term_report`.
  If it would also block a term with deliberate conversions, narrow it
  (exact instead of phrase, longer phrase) or hold it.
- **Keyword conflict.** Match it against the enabled keywords from 2.5
  (read with `google_ads_gaql_query`). A negative that blocks your own
  keyword silently stops that keyword serving. Hold it.
- **Narrowest level.** Ad group level when one ad group is the problem,
  campaign level when one campaign is, a shared list only when the same
  waste shows in several campaigns.
- **Narrowest match type.** Exact for one wasteful query; phrase for a
  wasteful word pair; a single-word negative only for a word that is never
  wanted (a job board's name, "salary").

Anything that fails a check goes under "Held for review" with the reason.

## 5. Output

Save the full list (Markdown or CSV) where the user can review it. Lead with
the totals, then one table per verdict:

| Search term | Campaign / ad group | Brand? | Cost | Clicks | Deliberate conv. | Cost / conv. | Weeks with conv. | Verdict | Proposed change | Reason |
|---|---|---|---|---|---|---|---|---|---|---|

- **Totals first:** spend in the window, spend the report accounts for,
  spend proposed for blocking, and brand versus non-brand spend and
  deliberate conversions, each on its own line.
- **Block:** the exact negative text, match type and level (ad group,
  campaign or shared list) for each.
- **Scale:** the keyword text, match type and target ad group for each.
- **Brand: incrementality questions:** brand spend and conversions by
  campaign, with no verdict on cost.
- **Held for review:** each held item and why.
- **Watch:** terms that get a verdict at the next review.
- **Competitor terms:** sorted by the same rules, in their own table.

Name every campaign, ad group, list and conversion action. An ID alone is
not readable; put it in parentheses after the name. Conversions are whole
numbers. Stop here: the list is a proposal until the user approves it.

## 6. Apply, only after review, only through `google-ads-safe-changes`

This skill never writes. Once the user has read the list and said yes to
named items:

- Follow the `google-ads-safe-changes` skill for every change. It needs
  write mode, which the user turns on in the server's environment.
- New keywords land PAUSED with an audit label and serve only after a
  separate yes to enable them.
- Negatives are written on the first call, with no preview, so show the
  exact negative text, match type and level and get the yes before the
  call.
- Apply in batches the user approved, and read each one back with
  `google_ads_gaql_query` against the tables in 2.5.

## 7. After

Re-run this triage on the next 6-week window, not next week. Judge a block
by whether non-brand spend moved to converting terms over that trend, and a
scale by whether the new keyword kept its cost per deliberate conversion
near target once it had its own bid. A one-week drop or spike after a change
is not a result.
