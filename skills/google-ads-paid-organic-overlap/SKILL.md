---
name: google-ads-paid-organic-overlap
description: "When the user wants to know where paid search and organic search overlap: whether brand search ads earn clicks organic results would have won anyway, which non-brand queries are bought where the site already ranks, which converting paid queries have no organic presence, or asks 'are we paying for clicks we'd get for free', 'should we bid on our brand', 'paid vs organic', 'SEO and PPC overlap' or 'brand cannibalization'. Joins the Google Ads search-term report to Google Search Console query data, splits brand from non-brand by query text, and frames every overlap as an incrementality question with a proposed test, never as a verdict that low brand cost per acquisition is a win. Run quarterly or before a brand-budget decision. Read-only: every call is a read through the mcp-google-ads and mcp-search-console servers."
metadata:
  version: 1.0.0
  author: Mark Harnett
  requires: "mcp-google-ads (read-only tools only; write mode not needed) and mcp-search-console"
---

# Google Ads Paid-Organic Overlap

Paid search and organic search answer the same query on the same results
page. Where the site already ranks first, some of the paid clicks would have
arrived as organic clicks at no cost. Where it does not rank, paid may be the
only way the buyer finds it. This skill measures that overlap query by query
and turns it into the right question: **how much of this paid traffic is
incremental?**

It joins two read-only sources:

- the [mcp-google-ads](https://github.com/mharnett/mcp-google-ads) server for
  paid queries, cost and conversions;
- the [mcp-search-console](https://github.com/mharnett/mcp-search-console)
  server (`gsc_search_analytics`, `gsc_list_sites`, `gsc_get_client_context`)
  for organic queries, clicks, impressions and average position.

Nothing here changes either account. The output is a set of incrementality
questions and the tests that would answer them.

## 1. Before you start

- **Pin both accounts.** Call `google_ads_get_client_context` and
  `gsc_get_client_context`, or pass `customer_id` and `site_url` to every
  call. Say which Google Ads account and which Search Console property you
  are joining. `gsc_list_sites` shows the properties you can read; use the
  one that covers every landing page the ads send traffic to (a domain
  property, or the `https://www.` property if that is where the ads land).
- **Pick the window.** One quarter (13 weeks) for totals, read as a weekly
  trend. Never call a change from one week against the last; a one-week
  swing usually reverts. Search Console data lags by about three days, so end
  both windows three days before today. Search Console keeps 16 months of
  history, which caps any look-back.
- **Keep history whole.** Include paused and removed campaigns, ad groups and
  keywords. A removed brand campaign still spent in the weeks it ran, and
  those weeks are the best natural experiment you have (3.3). The report
  tools do not filter on status. In raw GAQL, select the status column to
  label rows; never filter historical metrics on current status.
- **Get the brand term list from the user.** Brand is decided by the query
  text, not by which campaign served it. Ask for the company name, product
  names, common misspellings and the bare domain. Write it once as a regular
  expression (`acme|acmee|acme\.com|widgetpro`) and use the same list for
  both sources.
- **Get the incrementality multipliers, or set priors.** A multiplier is
  incremental conversions divided by platform-reported conversions, per
  channel and funnel stage. Ask whether brand or non-brand search has been
  tested and record each value with its source, date and range. With no
  test, use a low prior for brand (for example 0.25, range 0.1 to 0.5) and
  a higher one for non-brand (for example 0.7, range 0.5 to 0.9), and label
  both as untested priors. Never use 1.0 for an untested channel.

**These systems measure different things.** Google Ads counts paid clicks
and the conversions it attributes to them. Search Console counts organic
clicks and impressions on Google Search. A query can have both. A gap
between the two is not a discrepancy to reconcile; it is the overlap this
skill measures.

**Reading results.** The Google Ads server returns enums as numbers and
money in micros (divide by 1,000,000). GAQL has no `OR`; run a second query.
Any result from either server that carries `truncated: true` is partial:
narrow the window or add a filter and re-run until it is absent. Never sum a
truncated result.

## 2. Pull the data

### 2.1 Paid queries

**Run** `google_ads_search_term_report` for the window. It returns every
query that triggered a Search ad, with campaign, ad group, clicks, cost and
conversions, for paused and removed campaigns too. For which conversion
action each query drove, run `google_ads_search_term_report_by_conversion`
and keep only deliberate actions (demo request, contact sales, qualified
lead). Engagement and micro-conversions say nothing about incrementality.

Search Partners traffic has no organic counterpart in Search Console, so
compare only Google Search. Run (`google_ads_gaql_query`):

```sql
SELECT campaign.name, campaign.status, search_term_view.search_term, segments.ad_network_type,
       metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
FROM search_term_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND segments.ad_network_type = 'SEARCH'
```

Then check coverage: the search-term report hides low-volume queries, so sum
its cost and compare with campaign cost over the same window.

```sql
SELECT campaign.name, campaign.status, segments.ad_network_type,
       metrics.cost_micros, metrics.conversions
FROM campaign
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND campaign.advertising_channel_type = 'SEARCH'
  AND segments.ad_network_type = 'SEARCH'
  AND metrics.cost_micros > 0
```

Performance Max does not appear in `search_term_view`. If a Performance Max
campaign runs, read its query categories with `google_ads_search_term_insights`
one campaign at a time, and drill into a brand category with
`google_ads_search_term_insight_terms`. Brand traffic there belongs in the
brand side of 3.2.

- **Red flag:** visible search terms cover well under three quarters of
  Search cost; a Performance Max campaign has a brand category and no brand
  exclusion.
- **Do:** state the coverage share next to every total, and treat what the
  hidden share might do as unknown rather than zero.

### 2.2 Organic queries

**Run** `gsc_search_analytics` with `dimensions: "query"`,
`search_type: "web"`, `row_limit: 25000` and the same window as
`google_ads_search_term_report`. Then run it twice more, split by brand,
so neither side is cut by the row limit:

- `dimension_filter: "query includingRegex <brand list>"`
- `dimension_filter: "query excludingRegex <brand list>"`

If the ads target only some countries, organic clicks from elsewhere are not
competing with them. The server takes one filter per call, so keep the brand
filter and add `country` to the dimensions (`dimensions: "query,country"`),
then keep only the targeted countries' rows (ISO 3166-1 alpha-3, lower case,
such as `usa`).

Then pull the property total with `dimensions: "date"` and no query filter.
Search Console leaves rare and anonymized queries out of query-level rows,
so the query rows add up to less than the total. That gap is the share of
organic clicks this analysis cannot see.

- **Red flag:** query rows cover well under half of organic clicks; the
  property does not cover the ads' landing pages.
- **Do:** report the coverage share; for a non-brand set with poor coverage,
  narrow by landing page (`dimension_filter: "page contains /pricing"`)
  and pull `dimensions: "query,page"` for the pages the ads use.

### 2.3 Weekly brand trend on both sides

The overlap moves when paid brand spend moves. Pull both sides as weekly
series for the full look-back (up to 16 months), including weeks when brand
campaigns were paused, limited by budget or removed.

Paid (`google_ads_gaql_query`), once with the brand term and once more per
spelling variant, since GAQL has no `OR`:

```sql
SELECT segments.week, segments.ad_network_type, campaign.name, campaign.status,
       search_term_view.search_term,
       metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
FROM search_term_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND segments.ad_network_type = 'SEARCH'
  AND search_term_view.search_term LIKE '%<brand>%'
```

Each pull can return a query that another spelling also matched, so keep
`search_term_view.search_term` and drop duplicate query-week-campaign rows
before summing.

Organic: `gsc_search_analytics` with `dimensions: "date"` and
`dimension_filter: "query includingRegex <brand list>"` (add `country` to
the dimensions if you filtered countries in 2.2), summed to the same
Monday-start weeks Google Ads uses for `segments.week`.

- **Red flag:** fewer than 6 weeks of overlapping data on either side.
- **Do:** say the trend is too short to read, and keep the window open
  rather than call it.

## 3. Join and read

### 3.1 Join the queries and bucket them

Lower-case and trim both query columns, collapse repeated spaces, and join
on exact text. Do not fuzzy-match: close variants are already merged into
the paid search term by Google, and a loose match invents overlap. Tag each
query brand or non-brand by the term list, whatever campaign served it. Sum
the paid side across campaigns from `google_ads_search_term_report` first,
so a query served by two campaigns is one row.

Put every query in one bucket:

| Bucket | Rule |
|---|---|
| Both, organic strong | paid clicks > 0, organic average position 3 or better |
| Both, organic weak | paid clicks > 0, organic average position worse than 3 |
| Paid only | paid clicks > 0, no organic row |
| Organic only | organic clicks > 0, no paid row |

Average position in Search Console is impression-weighted across all
appearances, so treat the cut at 3 as a sort key, not a fact about any one
results page.

- **Red flag:** brand queries served by non-brand campaigns. They make
  non-brand cost per acquisition look better than it is.
- **Do:** report non-brand cost per acquisition with those queries removed,
  and list the campaigns and queries involved by name.

### 3.2 Brand: an incrementality question, not a win

Brand cost per acquisition (CPA) should be far cheaper than non-brand: the
searcher already chose you. A low brand CPA is the expected baseline, not a
result, and it says nothing about whether the ads caused the conversions.
Never report it as a success.

For the brand rows from 3.1, compute:

- paid clicks, organic clicks and their sum per week, with the paid share of
  combined clicks;
- platform CPA from `google_ads_search_term_report` totals, then
  **incremental CPA = platform CPA ÷ brand multiplier**, shown with the
  multiplier's range;
- the same incremental CPA for non-brand, using its own multiplier.

Then ask the questions the data cannot settle alone:

- With the site ranking first for its own name, what share of paid brand
  clicks would have arrived organically?
- Do competitors bid on the brand? Read Auction insights for the brand
  campaigns in the Google Ads UI. Competitor ads above the organic result
  are the main case for paying for brand.
- Is the brand incremental CPA still below the non-brand incremental CPA?
  If so, brand spend can be defended on cost even at a low multiplier; if
  not, the test in 3.3 decides it.

- **Red flag:** a summary that compares brand CPA with non-brand CPA and
  calls brand the better performer; a brand multiplier of 1.0; an untested
  multiplier presented as measured.
- **Do:** lead with the incremental CPA range and the open question, and
  name the brand campaigns.

### 3.3 History first, then a test

Before proposing a test, look for one that already happened. In the weekly
series from 2.3 (pulled with `google_ads_gaql_query`), find weeks where paid
brand clicks fell sharply: a campaign paused, removed, limited by budget or
outbid. Compare combined brand clicks (paid plus organic) and brand
conversions across at least 6 weeks either side.

- Combined clicks roughly flat while paid fell: organic absorbed the paid
  clicks; the brand multiplier is low.
- Combined clicks fell with paid: some paid brand clicks were incremental.
- Other things moved at the same time (a launch, a press spike, a
  seasonal peak): the window is confounded; say so.

A natural experiment is evidence, not proof. If none exists, or it is
confounded, propose a controlled test instead: a geographic holdout with
brand search off in matched regions, or scheduled on/off periods, read on
combined clicks and on deliberate conversions from the CRM, not on paid
clicks. Making that change is a write; stage it through the
`google-ads-safe-changes` skill with the user's approval. This skill only
proposes it.

### 3.4 Non-brand overlap

Non-brand is where most paid budget goes and where the overlap is less
obvious. Read each bucket from 3.1 with cost and conversions from
`google_ads_search_term_report`:

- **Both, organic strong.** The site already ranks in the top three, and paid
  also buys the click. Incrementality is uncertain. Rank these queries by
  cost; the top few are candidates for the same kind of test as 3.3, not for
  a cut.
- **Both, organic weak.** Paid is doing most of the work. Likely incremental.
  The organic page is a content question for whoever owns search engine
  optimization (SEO).
- **Paid only, converting.** Paid is the only presence. Likely incremental;
  the strongest SEO content gap. List the landing pages the ads use.
- **Organic only, high intent.** Queries with buying intent (pricing, demo,
  vendor comparison) that rank but carry no paid row. Check
  `google_ads_keyword_performance` and the negatives before treating one as
  missing coverage; adding a keyword is a write and goes through
  `google-ads-safe-changes`.

- **Red flag:** a recommendation to cut a non-brand query because it ranks
  organically, with no test and no look at the cost of the last spend step.
- **Do:** state the cost per conversion of the marginal spend over 6 or more
  weeks before suggesting any budget move, and test before cutting.

## 4. The question to take away

End with one paragraph in this shape:

> **[Share]** of paid brand clicks in **[window]** came on queries where the
> site ranks first organically, across **[campaigns named]**. Platform brand
> CPA is **[x]**; at a brand multiplier of **[m, range, source]** the
> incremental brand CPA is **[x ÷ m]** against **[y]** for non-brand. The open
> question is **[question]**. The evidence so far is **[natural experiment or
> none]**. The next step is **[test]**, read on **[combined metric]** over
> **[6+ weeks]**.

- Name every campaign and conversion action. An ID alone is not readable;
  put it in parentheses after the name.
- Counts (clicks, conversions) are whole numbers. CPA, click-through rate and
  shares keep their decimals.
- State both coverage shares (2.1, 2.2) next to every total.
- This skill only reads. Any pause, budget or keyword change goes through
  `google-ads-safe-changes`.

## Output

One table per section, then the paragraph:

| Bucket | Brand / non-brand | Queries | Paid clicks | Paid cost | Conversions | Organic clicks | Avg organic position | Question |
|---|---|---|---|---|---|---|---|---|
| Both, organic strong | Brand | count | sum | sum | sum | sum | weighted | what to test |

A cell you cannot fill says which data is missing and who has it.
