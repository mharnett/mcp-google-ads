---
name: google-ads-rsa-copy-review
description: "When the user wants to review, rewrite or judge responsive search ad (RSA) copy in Google Ads: 'are our ads any good', 'which ad groups need new copy', 'rewrite these headlines', 'did the new ads work', or an RSA audit before or after a launch. Judges copy by impression-weighted Expected CTR from the keyword quality components, never by Ad Strength (which scores asset variety, not performance). Checks that no headline or description echoes the text inside an image asset, that each ad's promise matches its landing page, and drafts replacements that fit 30/90 characters by writing new lines, never by cutting old ones. Every check is a read-only call to the mcp-google-ads server; drafts are validated with google_ads_validate_ad, which creates nothing."
metadata:
  version: 1.0.0
  author: Mark Harnett
  requires: "mcp-google-ads (read-only tools only; write mode not needed)"
---

# Google Ads RSA Copy Review

A runnable review of responsive search ad (RSA) copy. It answers three
questions in order: which ad groups have a copy problem, what is wrong with
the copy they serve, and what to write instead. It ends in validated drafts,
not in live ads.

Every check is a read-only call to the
[mcp-google-ads](https://github.com/mharnett/mcp-google-ads) server.
`google_ads_validate_ad` checks a draft without creating it. Creating,
enabling or pausing ads belongs to the `google-ads-safe-changes` skill.

## The four rules

1. **Judge copy by impression-weighted Expected CTR, never by Ad Strength.**
   Expected click-through rate (CTR) is Google's estimate of how likely an ad
   is to be clicked for a keyword. Weighted by impressions, it shows where the
   copy loses the auction. Ad Strength counts how many different headlines and
   descriptions an ad has. An ad rated Excellent can lose every auction it
   enters, and an ad rated Poor can win them.
2. **Never truncate copy.** Headlines are at most 30 characters, descriptions
   at most 90, display paths at most 15. A line that does not fit is dropped
   and replaced with a different line written to fit. Never cut the end off,
   never squeeze words out with abbreviations the buyer would not search for,
   and never drop letters to make a count.
3. **Copy never repeats the text inside an image.** When an image asset shows
   with the ad, a headline that says the same words wastes the second line of
   the ad. The image carries its message; the text carries a different one.
4. **Each ad matches its own landing page.** What the ad promises (the offer,
   the audience, any number or claim) must be on the page the ad sends to,
   above the fold. Message match is judged per ad, not per campaign.

## 1. Before you start

- **Pin the account.** Call `google_ads_get_client_context`, or pass
  `customer_id` to every call, and say which account you are reviewing.
- **Pick the window.** Read at least 6 weeks of impressions. A copy verdict
  from one week is noise.
- **Keep history whole.** The report tools include paused and removed ads and
  keywords that served in the window. Keep them: a paused ad's results are
  evidence about the copy it carried.
- **Split brand from non-brand.** Brand ads earn high CTR because the
  searcher already wants you. Review the two groups separately and never hold
  brand CTR up as the bar for non-brand copy.
- **Name everything.** In anything a person reads, give the campaign, ad
  group and ad by name, with an ID in parentheses after it if needed.

**Reading results.** The server returns enum fields as numbers. For Expected
CTR (`search_predicted_ctr`): 2 = below average, 3 = average, 4 = above
average, 0 or 1 = no rating. Money is in micros (divide by 1,000,000).

## 2. Checks

### 2.1 Find the copy problem: impression-weighted Expected CTR

**Run** `google_ads_keyword_performance` over the window, filtered to the
campaigns under review. Each row has the keyword's impressions and its
current Expected CTR rating.

For each ad group, add up impressions by rating:

| Ad group | Impressions | Below average | Average | Above average | No rating |
|---|---|---|---|---|---|
| name (id) | total | % of impressions | % | % | % |

Rank ad groups by below-average impressions (the count, not the share), so
the ones costing the most auctions come first. Keep "No rating" as its own
column; it is usually low-volume keywords, and dropping it makes the
weighted shares look better than they are.

The rating is a current snapshot, not a value for the window. Save today's
table with the date: it is the baseline the after-read in section 3 compares
against.

- **Red flag:** most of an ad group's impressions on below-average Expected
  CTR; a top-impression keyword rated below average while ad relevance (the
  `creative_quality_score` column) is also below average, which means the copy
  does not speak to that query.
- **Do:** take the ad groups with the most below-average impressions into
  2.2 to 2.5. Leave ad groups that are mostly average or above alone; their
  copy is not the constraint.

### 2.2 Read what actually served

**Run** `google_ads_ad_performance` for the flagged ad groups over the same
window. Each row has the headlines, descriptions, display paths, final URLs,
status and the ad's impressions, clicks and CTR. Then read which lines
Google served and how often (`google_ads_gaql_query`):

```sql
SELECT ad_group.name, ad_group_ad.ad.id, ad_group_ad_asset_view.field_type,
       ad_group_ad_asset_view.pinned_field, ad_group_ad_asset_view.performance_label,
       asset.text_asset.text, metrics.impressions
FROM ad_group_ad_asset_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION')
  AND ad_group.id = <ad group id>
ORDER BY metrics.impressions DESC
```

Read the copy the way a searcher sees it: two or three headlines and one or
two descriptions, in any order. For the queries behind the flagged keywords,
pull the actual search terms with `google_ads_search_term_report`.

- **Red flag:** headlines that never name the buyer, the problem or the
  offer; the searched phrase nowhere in the high-impression headlines; lines
  that only make sense in sequence (a sentence split over headline 1 and 2)
  without being pinned; most impressions on two or three lines while the rest
  barely serve.
- **Do:** keep the lines carrying impressions with a reason to; mark for
  replacement the lines Google rarely serves and the lines that miss the
  query. The asset performance label is Google's relative ranking within the
  ad, not a test result: use it to choose which lines to look at, never as the
  verdict.

### 2.3 Copy that echoes an image

**Run** (`google_ads_gaql_query`): image assets that can show with the ads,
at ad group and at campaign level.

```sql
SELECT ad_group.name, asset.name, asset.image_asset.full_size.url
FROM ad_group_asset
WHERE ad_group_asset.field_type = 'AD_IMAGE'
  AND ad_group_asset.status = 'ENABLED'
  AND ad_group.id = <ad group id>
```

```sql
SELECT campaign.name, asset.name, asset.image_asset.full_size.url
FROM campaign_asset
WHERE campaign_asset.field_type = 'AD_IMAGE'
  AND campaign_asset.status = 'ENABLED'
  AND campaign.id = <campaign id>
```

Open each image URL and write down the words in the image. Compare them with
every headline and description from 2.2, and with each draft in 2.5.

- **Red flag:** a headline or description that says what the image says,
  word for word or in the same idea ("Free 30-Day Trial" in both).
- **Do:** keep the image's message in the image and give the text a
  different job: the qualifier, the proof or the next step.

### 2.4 Message match, ad by ad

**Run** `google_ads_ad_performance` (from 2.2) for each ad's final URL, and
check where traffic actually landed (`google_ads_gaql_query`), since final
URL expansion can send clicks elsewhere:

```sql
SELECT ad_group.name, expanded_landing_page_view.expanded_final_url,
       metrics.clicks, metrics.conversions
FROM expanded_landing_page_view
WHERE segments.date BETWEEN '<start>' AND '<end>'
  AND ad_group.id = <ad group id>
  AND metrics.clicks > 0
```

Open each page with your own web tools (this server does not fetch pages)
and score every ad against its page:

| Ad | Page | Offer on page | Audience on page | Claims on page | Headline echo | Verdict |
|---|---|---|---|---|---|---|
| ad group name, ad (id) | URL | yes / no | yes / no | each number or claim: found / missing | does the page headline repeat the ad's main promise | Match / Partial / Mismatch |

Quote the page text you matched against, so the verdict can be checked.

- **Red flag:** the ad promises a demo, price, trial or number the page does
  not show; the ad names an audience the page does not; the page headline is
  about something else; the expanded URLs include pages nobody chose.
- **Do:** fix the mismatch on whichever side is wrong. If the page is right
  for the query, rewrite the ad; if the ad is right, the page change goes to
  whoever owns the page.

### 2.5 Draft replacements that fit

Write replacement lines for what 2.2 to 2.4 marked, then **run**
`google_ads_validate_ad` on the full draft ad (all headlines, descriptions,
final URL, both display paths and a label). It checks the 30/90/15 limits as
Google counts them (Chinese, Japanese and Korean characters count as two),
the API minimums and the house floor of 15 headlines and 4 descriptions, and
returns editorial-policy warnings.

- Write each line to fit. If a line is over the limit, delete it and write
  another one; do not trim it. If deleting leaves the ad short of 15
  headlines or 4 descriptions, write more distinct lines rather than padding
  with near-copies, which the repetition warning will catch.
- Each headline must stand on its own in any position. Pin only when a line
  must appear (a legal disclaimer, the brand) and say why.
- Put the searched phrase, the buyer and the offer in the headlines; a
  qualifier ("for teams of 500+") that cuts unwanted clicks is worth more
  than a line that lifts CTR from people who will never buy.
- Re-run 2.3 against the drafts: no line may repeat the image text.
- Re-run the 2.4 table against the drafts: every claim must be on the page.
- Fix every warning `google_ads_validate_ad` returns, or name why it stays
  (an acronym the capitals check flags goes in `acronyms`).

### 2.6 What Ad Strength is for

**Run** `google_ads_get_ad_strength` only to find ads short of headlines or
descriptions, which the house floor in 2.5 already covers. Ad Strength is
never a reason to keep, rewrite or pause copy, and a better rating is never
the goal of a rewrite.

## 3. After the new copy runs

New ads are created PAUSED and go live only with the user's yes, through the
`google-ads-safe-changes` skill. Once they have served for 6 or more weeks:

- Re-run the 2.1 table and compare it with the saved baseline: the share of
  impressions on below-average Expected CTR should fall.
- Check that the deliberate conversion (demo request, qualified lead) rate did
  not fall with `google_ads_ad_performance_by_conversion`. Higher CTR that
  brings the wrong searchers is not a win.
- Read it on the full window, not week over week.

## Output

One table per check, then a short list of the ad groups to rewrite, in order:

| Check | Ad group | Evidence | Verdict | Fix |
|---|---|---|---|---|
| 2.1 Expected CTR | name (id) | below-average share of impressions, top keywords | OK / Flag / Can't tell | rewrite, or leave |

Then each draft ad as validated by `google_ads_validate_ad`: its headlines and
descriptions with character counts, the final URL, the 2.4 verdict for that
URL and any warning left with its reason. "Can't tell" says which data is
missing and who has it.
