# Changelog

## Unreleased

### Features

* add google_ads_update_campaign_audience_mode: switches campaigns' audiences between OBSERVATION and TARGETING, changing only the AUDIENCE target restriction. Dry-run by default, optional `expected_old`, reads back after the write, labels each changed campaign.

* add google_ads_attach_campaign_user_list: attaches a user list to campaigns, or excludes it with `negative: true`. Dry-run by default. A positive attach is refused on a campaign not in OBSERVATION unless `accept_restricted_delivery: true`.

* add skills/google-ads-program-audit: a read-only audit playbook for a stalled B2B Google Ads program (setup before assets: bidder training, CRM import, auto-apply, broad match and negatives, Search Partners, Performance Max and AI Max, location, landing pages, budget; then offer, message, landing page). Every GAQL query in it was run against a live account. src/skillDocs.test.ts keeps skills to registered, read-only tools.

* add google_ads_update_recommendation_subscriptions: turns Recommendations > Auto-apply on (ENABLED) or off (PAUSED) per recommendation type, e.g. RESPONSIVE_SEARCH_AD and RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH. Dry-run by default, reads current subscriptions first, optional `expected_old`; pausing a type with no subscription is a no-op.

* SEARCH campaigns now create with search partners and the Display Network OFF (previously omitted, so Google's defaults turned both on). Add google_ads_update_campaign_network_settings: sets `search_partners` and/or `display_network` on SEARCH campaigns, writing only those leaf fields. Dry-run by default, optional `expected_old`, refuses non-SEARCH campaigns, auto-applies the claude-MM-DD-YY campaign label.

* keyword labelling: google_ads_pause_keywords now auto-applies today's claude-MM-DD-YY label (plus optional `labels`), best-effort like google_ads_enable_keywords, so a label failure never fails a landed pause. google_ads_apply_label accepts `criterion_resource_names` to label existing keywords; every name must belong to customer_id or nothing is labelled.

* add google_ads_link_asset_to_ad_group: links an existing SITELINK / CALLOUT / STRUCTURED_SNIPPET (or, with explicit_lead_form_request, LEAD_FORM) asset to ad groups. Dry-run by default; reads each ad group first and reports its name, campaign, current and resulting enabled link count; warns when a sitelink link would leave an ad group under 4 ad-group sitelinks (the first ad-group sitelink switches off campaign-level sitelinks there); skips ad groups that already have the asset; reads back after confirm; returns a claude-MM-DD-YY audit_label since ad-group links carry no label field. Pause a link by passing its returned adGroupAssets resource name to google_ads_pause_asset_links. Replaces a one-off client script.

### Bug Fixes

* google_ads_update_ad_asset_automation now accepts GENERATE_ANIMATED_IMAGES_FROM_OTHER_ASSETS, which Google turns on by default for Demand Gen image ads. It also reads each ad first and sends back every setting you did not name; it used to send only the named types, and Google turns a type left out of the list back on. The result lists them in `preserved_settings`. If any ad's settings cannot be read or sent back in full, nothing is written.

* google_ads_attach_user_list_audience with mode OBSERVATION (the default) no longer restricts delivery on an ad group that has no audience targeting setting, which Google treats as Targeting. It now sets `bid_only: true` in the same atomic request as the attach, keeping other target restrictions. It refuses an ad group or campaign explicitly on TARGETING, and an ad group with no setting that already has audiences. The dry run shows each ad group's setting change; the result reads it back.

* google_ads_attach_user_list_audience with mode TARGETING now sends `bid_only: false`. It sent `target_all`, which is not an API field and was dropped, and it replaced the ad group's whole target_restrictions list; other restrictions are now kept.

* google_ads_attach_user_list_audience with mode TARGETING now attaches the list and sets `bid_only: false` in one atomic request, as OBSERVATION already did. It used two requests, so a failure between them left the list attached in the wrong mode. An ad group already on Targeting, directly or through its campaign, is only attached to: its setting is not rewritten and it gets no ad group label.

* google_ads_create_and_attach_audience_bundle's description no longer says a bundle never restricts delivery. With optimized targeting off, a Demand Gen ad group serves only to the attached audience; with it on, Google documents the audience as a signal it may go beyond. Description only; what the tool sends is unchanged.

* google_ads_create_campaign (DEMAND_GEN) no longer sends `network_settings.target_content_network`. Google now refuses it on a Demand Gen create, `false` included (`context_error: OPERATION_NOT_PERMITTED_FOR_CONTEXT`). Checked with validate_only against a live account: the other three network flags are accepted, and so is omitting the block. SEARCH still sends all four flags.

* google_ads_create_campaign is now one atomic request. The budget, the campaign and its geo/language criteria go in a single GoogleAdsService.mutate, linked by temporary resource names. Before, the budget was created first and was left behind as an orphan whenever Google refused the campaign. Adds `validate_only`, which has Google check the whole create and creates nothing. The result now includes `budget_resource_name`.

* google_ads_update_demand_gen_multi_asset_ad now edits headlines and descriptions IN PLACE through AdService (same ad ID, status and history), the edit the Google Ads UI makes. It used AdGroupAdService, which answers IMMUTABLE_FIELD for any nested ad field, and its description told callers to rebuild the ad (new ID, lost history, paused auto-generated video siblings). Checked with validate_only on a live Demand Gen multi-asset ad: unchanged copy is refused with IMMUTABLE_FIELD on the old path and accepted through AdService. Adds `validate_only`; validates the resulting full copy, so a headlines-only edit no longer fails for missing descriptions; labels every linked ad group ad; refuses `long_headlines` (not an API field on multi-asset ads, so it was silently dropped) and pinned headlines (Demand Gen does not pin); refuses non-multi-asset ads.

## [4.1.0](https://github.com/mharnett/mcp-google-ads/compare/v4.0.0...v4.1.0) (2027-01-01)


### Features

* campaign audience mode and campaign user-list attach/exclude tools ([#177](https://github.com/mharnett/mcp-google-ads/issues/177)) ([ff6f6c9](https://github.com/mharnett/mcp-google-ads/commit/ff6f6c9bd61ff107bbaa19f0db4dc23fad93a955))


### Bug Fixes

* attach a Targeting audience and its setting in one atomic request ([#180](https://github.com/mharnett/mcp-google-ads/issues/180)) ([7f10fc3](https://github.com/mharnett/mcp-google-ads/commit/7f10fc36e5ca141c2183853171ad5042cb9b5872))
* keep an Observation audience attach from restricting ad group delivery ([#179](https://github.com/mharnett/mcp-google-ads/issues/179)) ([b3508fc](https://github.com/mharnett/mcp-google-ads/commit/b3508fcbbea2c092a291646902eaa3b344f77f00))
* turn animated images off without resetting an ad's other automation settings ([#181](https://github.com/mharnett/mcp-google-ads/issues/181)) ([c6213fa](https://github.com/mharnett/mcp-google-ads/commit/c6213fa07f5eacc8ebfb53149ff41c653d41e2be))

## [4.0.0](https://github.com/mharnett/mcp-google-ads/compare/v3.1.2...v4.0.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* a malformed tools/call (no name, or non-object arguments) now gets JSON-RPC -32602 instead of -32603.

### Features

* move to MCP TypeScript SDK v2 (@modelcontextprotocol/server 2.6) and zod 4 ([#175](https://github.com/mharnett/mcp-google-ads/issues/175)) ([b3b68d8](https://github.com/mharnett/mcp-google-ads/commit/b3b68d85b45817f0839087db1a9987841562fa7d))

## [3.1.2](https://github.com/mharnett/mcp-google-ads/compare/v3.1.1...v3.1.2) (2026-12-18)


### Bug Fixes

* **experiments:** list_experiments lists every type, can include REMOVED ([#173](https://github.com/mharnett/mcp-google-ads/issues/173)) ([7c62189](https://github.com/mharnett/mcp-google-ads/commit/7c62189d1ca0aad2805f8d76025452eecd229639)), closes [#172](https://github.com/mharnett/mcp-google-ads/issues/172)

## [3.1.1](https://github.com/mharnett/mcp-google-ads/compare/v3.1.0...v3.1.1) (2026-12-18)


### Bug Fixes

* **end_experiment:** send EndExperimentRequest.experiment, not resource_name ([#170](https://github.com/mharnett/mcp-google-ads/issues/170)) ([50b1652](https://github.com/mharnett/mcp-google-ads/commit/50b1652bd5af0c0fce346f110f837ace6bd061fe))

## [3.1.0](https://github.com/mharnett/mcp-google-ads/compare/v3.0.0...v3.1.0) (2026-12-17)


### Features

* revert bids, final URLs and new-budget swaps ([#165](https://github.com/mharnett/mcp-google-ads/issues/165)) ([0db2ad6](https://github.com/mharnett/mcp-google-ads/commit/0db2ad603237a1b18fb5366174c3c61af98e0257))
* **skills:** plain-language SUMMARY at the top of the program-audit Script log ([#166](https://github.com/mharnett/mcp-google-ads/issues/166)) ([2cb1a4f](https://github.com/mharnett/mcp-google-ads/commit/2cb1a4f368de1aa4d9e5ec5e4518258c81029337))
* **skills:** read-only Google Ads Script for the program audit (all 13 checks, draft) ([#163](https://github.com/mharnett/mcp-google-ads/issues/163)) ([4d83bb0](https://github.com/mharnett/mcp-google-ads/commit/4d83bb0da2373ab4e25648606d3a96082c8e363c))
* warn when a negative in place would block a keyword being added ([#157](https://github.com/mharnett/mcp-google-ads/issues/157)) ([3326fd1](https://github.com/mharnett/mcp-google-ads/commit/3326fd131a566176bdf37a7956bc2f9ec38c2310))
* warn when a negative in place would block a keyword being enabled ([#159](https://github.com/mharnett/mcp-google-ads/issues/159)) ([7cc6bc3](https://github.com/mharnett/mcp-google-ads/commit/7cc6bc3e6d0851f5d69fd4ff521991667b50a717))


### Bug Fixes

* **skills:** program-audit Script v2, fewer false flags and no generic advice ([#167](https://github.com/mharnett/mcp-google-ads/issues/167)) ([97210f1](https://github.com/mharnett/mcp-google-ads/commit/97210f147f8ca59c18646ff5d842ce0d5d4b7112))
* **update_campaign_ad_urls:** edit ads in place through AdService ([#168](https://github.com/mharnett/mcp-google-ads/issues/168)) ([3326429](https://github.com/mharnett/mcp-google-ads/commit/33264290974aff8a5f6a1ca55285ceb0be7f5452))

## [3.0.0](https://github.com/mharnett/mcp-google-ads/compare/v2.3.0...v3.0.0) (2026-12-15)


### ⚠ BREAKING CHANGES

* requires Node.js 22.12 or newer (google-ads-api 26 is ES module only). Update helpers now build the mask from every key of a plain object: an empty list (final_urls: [], url_custom_parameters: []) clears the field where 24.x silently dropped it. GAQL results over REST return repeated enum fields as numbers, not names.

### Features

* add google_ads_remove_campaign_locations ([#153](https://github.com/mharnett/mcp-google-ads/issues/153)) ([9b6f145](https://github.com/mharnett/mcp-google-ads/commit/9b6f14532c7dee06074082798f7b0f9bf060385e))
* **demand-gen:** append image assets to a DG multi-asset ad in place ([#154](https://github.com/mharnett/mcp-google-ads/issues/154)) ([c2ba734](https://github.com/mharnett/mcp-google-ads/commit/c2ba734b3c20a0b1b59ad8574537f11cfa44785f))
* google-ads-api 26.1.0 (API v26); developer token optional ([#156](https://github.com/mharnett/mcp-google-ads/issues/156)) ([42c29e1](https://github.com/mharnett/mcp-google-ads/commit/42c29e1f241898cc528d28e7b4ead6803e80fbdf))
* **negatives:** check adds against account-level lists and negatives already in place ([#151](https://github.com/mharnett/mcp-google-ads/issues/151)) ([dec9208](https://github.com/mharnett/mcp-google-ads/commit/dec9208531ca21cad3d1f259b99195e131d3e8fa))
* record before-values and add google_ads_revert_change ([#150](https://github.com/mharnett/mcp-google-ads/issues/150)) ([e2bf7bf](https://github.com/mharnett/mcp-google-ads/commit/e2bf7bf3b64716705b1e4f149bc3ba726f3dde57))

## [2.3.0](https://github.com/mharnett/mcp-google-ads/compare/v2.2.0...v2.3.0) (2026-12-11)


### Features

* **negatives:** refuse negatives that block live keywords; warn on one-word BROAD; report shared-list blast radius ([#149](https://github.com/mharnett/mcp-google-ads/issues/149)) ([f03cbfa](https://github.com/mharnett/mcp-google-ads/commit/f03cbfad5de952f5b796b79ade771cbda6800125))
* **skills:** add google-ads-search-term-triage skill ([#144](https://github.com/mharnett/mcp-google-ads/issues/144)) ([81213e0](https://github.com/mharnett/mcp-google-ads/commit/81213e03b32699feb176401561167792e37c695b))
* **skills:** google-ads-budget-bid-planner, plan budget and bid moves on marginal incremental CPA ([#146](https://github.com/mharnett/mcp-google-ads/issues/146)) ([869057c](https://github.com/mharnett/mcp-google-ads/commit/869057c54dfd1a32fd81d1cbecb7d76a1b6cab04))
* **skills:** google-ads-paid-organic-overlap, paid vs organic as an incrementality question ([#145](https://github.com/mharnett/mcp-google-ads/issues/145)) ([a5674f7](https://github.com/mharnett/mcp-google-ads/commit/a5674f7ec1aacc19d3384aa081900d31ca1c8ed6))
* **skills:** google-ads-rsa-copy-review, judge RSA copy by Expected CTR ([#143](https://github.com/mharnett/mcp-google-ads/issues/143)) ([df2348a](https://github.com/mharnett/mcp-google-ads/commit/df2348ac1842f20fbff3009574ae3d3c626662d6))
* **skills:** program-audit checks offline conversion upload health ([#148](https://github.com/mharnett/mcp-google-ads/issues/148)) ([2b9e81c](https://github.com/mharnett/mcp-google-ads/commit/2b9e81c0e4413d9a56301345b999dd791038b4d1))


### Bug Fixes

* **create_ad_group:** require explicit channels on Demand Gen ad groups ([#141](https://github.com/mharnett/mcp-google-ads/issues/141)) ([9ad9bce](https://github.com/mharnett/mcp-google-ads/commit/9ad9bceba19b305f3eabce985dee022f82a41905))

## [2.2.0](https://github.com/mharnett/mcp-google-ads/compare/v2.1.0...v2.2.0) (2026-12-09)


### Features

* **validate_ad:** warn on Google editorial-policy risks ([#139](https://github.com/mharnett/mcp-google-ads/issues/139)) ([3c989ef](https://github.com/mharnett/mcp-google-ads/commit/3c989ef13e8f5ad2653f79fa0aa642734099e314)), closes [#135](https://github.com/mharnett/mcp-google-ads/issues/135)


### Bug Fixes

* **create_campaign:** drop target_content_network on Demand Gen; atomic budget+campaign create ([#138](https://github.com/mharnett/mcp-google-ads/issues/138)) ([d55ecb9](https://github.com/mharnett/mcp-google-ads/commit/d55ecb97eb73b0636d6f9d96f1c18db4bb7e5a59))
* **create_campaign:** drop target_content_network on Demand Gen; make budget+campaign create atomic ([d55ecb9](https://github.com/mharnett/mcp-google-ads/commit/d55ecb97eb73b0636d6f9d96f1c18db4bb7e5a59))
* **demand-gen:** stop silently dropping videos; add DG video ad tool and read-back ([#137](https://github.com/mharnett/mcp-google-ads/issues/137)) ([57d5aed](https://github.com/mharnett/mcp-google-ads/commit/57d5aedf8c265135b43d79bcf6f5fa0fefcbb635))
* **validation:** count double-width characters as 2 in ad text limits ([#135](https://github.com/mharnett/mcp-google-ads/issues/135)) ([17549c5](https://github.com/mharnett/mcp-google-ads/commit/17549c537d995833c40e8dd807878d0450568c11))

## [2.1.0](https://github.com/mharnett/mcp-google-ads/compare/v2.0.0...v2.1.0) (2026-12-06)


### Features

* per-client write guards for URLs and campaign-name tokens ([746c43a](https://github.com/mharnett/mcp-google-ads/commit/746c43a607cb9a94fc2c05849e3365bc86efa7b8))
* URL and name-token write guards from per-client policy, default off ([#133](https://github.com/mharnett/mcp-google-ads/issues/133)) ([746c43a](https://github.com/mharnett/mcp-google-ads/commit/746c43a607cb9a94fc2c05849e3365bc86efa7b8))

## [2.0.0](https://github.com/mharnett/mcp-google-ads/compare/v1.16.1...v2.0.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET and GOOGLE_ADS_DEVELOPER_TOKEN must be set. There is no built-in client.

### Features

* require the user's own OAuth client; ship no embedded client ([#131](https://github.com/mharnett/mcp-google-ads/issues/131)) ([033200d](https://github.com/mharnett/mcp-google-ads/commit/033200dcf11433fffd7ab56f5a84056b40a5fe81))


### Bug Fixes

* answer initialize before the startup auth check finishes ([#127](https://github.com/mharnett/mcp-google-ads/issues/127)) ([1b4b487](https://github.com/mharnett/mcp-google-ads/commit/1b4b4878db2b30657771ed4f8f010dac38fcf8ba))
* exit non-zero when startup fails ([#130](https://github.com/mharnett/mcp-google-ads/issues/130)) ([1d56ef7](https://github.com/mharnett/mcp-google-ads/commit/1d56ef7073edc1fc765616ddccd5674fd1b10407))
* list paused keywords as pending changes; keep harness-started servers off the network ([#121](https://github.com/mharnett/mcp-google-ads/issues/121)) ([fcce16f](https://github.com/mharnett/mcp-google-ads/commit/fcce16f05d12ebfd6fe56bef7ef049480dc26fb6))
* report totals and page google_ads_list_pending_changes ([#128](https://github.com/mharnett/mcp-google-ads/issues/128)) ([42273f9](https://github.com/mharnett/mcp-google-ads/commit/42273f910057fd83abfa8dc46d2df13c409a2e24))

## [1.16.1](https://github.com/mharnett/mcp-google-ads/compare/v1.16.0...v1.16.1) (2026-11-24)


### Bug Fixes

* select search_subcategory in search_term_insight_terms ([#117](https://github.com/mharnett/mcp-google-ads/issues/117)) ([999d810](https://github.com/mharnett/mcp-google-ads/commit/999d810f05c1c6a53c4b0131ebad143c711850a0))

## [1.16.0](https://github.com/mharnett/mcp-google-ads/compare/v1.15.0...v1.16.0) (2026-11-24)


### Features

* mutate log lines name each written resource; insight ids stay exact strings ([#112](https://github.com/mharnett/mcp-google-ads/issues/112)) ([e60a1fe](https://github.com/mharnett/mcp-google-ads/commit/e60a1fe42bbbbaa0f3a3db6108d9bd42c6b54343))
* **skills:** google-ads-safe-changes, how an agent changes an account safely ([#115](https://github.com/mharnett/mcp-google-ads/issues/115)) ([84cb810](https://github.com/mharnett/mcp-google-ads/commit/84cb8105e99ef9e69468698d7626107bd7de9b78))


### Bug Fixes

* **demand-gen:** read logo asset names before the create and refuse person-photo logos ([#113](https://github.com/mharnett/mcp-google-ads/issues/113)) ([f2cc0a1](https://github.com/mharnett/mcp-google-ads/commit/f2cc0a1ad6b1f489ec1abebe951041d6c870ad2e))

## [1.15.0](https://github.com/mharnett/mcp-google-ads/compare/v1.14.0...v1.15.0) (2026-11-23)


### Features

* one log line per Google Ads API call; startup auth check at most every 30 min ([#110](https://github.com/mharnett/mcp-google-ads/issues/110)) ([a98ddac](https://github.com/mharnett/mcp-google-ads/commit/a98ddac8186aa0e0216b3a8bda450f427c790be3))

## [1.14.0](https://github.com/mharnett/mcp-google-ads/compare/v1.13.0...v1.14.0) (2026-11-22)


### Features

* **assets:** create asset links PAUSED; add google_ads_enable_asset_links ([#104](https://github.com/mharnett/mcp-google-ads/issues/104)) ([929010e](https://github.com/mharnett/mcp-google-ads/commit/929010ecb625eebca6cab62bb08c23ac4760a26c))
* **campaigns:** google_ads_update_campaign_end_date ([#96](https://github.com/mharnett/mcp-google-ads/issues/96)) ([457701c](https://github.com/mharnett/mcp-google-ads/commit/457701c71b4582b3d5c55909d0a79b56c4dbddf0))
* **skills:** google-ads-program-audit, a read-only B2B program audit ([#98](https://github.com/mharnett/mcp-google-ads/issues/98)) ([618698d](https://github.com/mharnett/mcp-google-ads/commit/618698d4f28706cb16ecb7ae8d9d84dbf96a36a4))


### Bug Fixes

* **assets:** label asset-link creates and pauses; see existing PAUSED ad-group links ([#105](https://github.com/mharnett/mcp-google-ads/issues/105)) ([1bc0a8d](https://github.com/mharnett/mcp-google-ads/commit/1bc0a8de021acc1bf6ba54c4c89d62d1bc15356f))
* **assets:** link_asset_to_campaign reads existing links first; placeholder ids in ad-group fixtures ([#107](https://github.com/mharnett/mcp-google-ads/issues/107)) ([b9fc81b](https://github.com/mharnett/mcp-google-ads/commit/b9fc81b76f22a4e210379fc8cbf75385f47fe994))
* **demand-gen:** edit multi-asset ad copy in place through AdService ([#99](https://github.com/mharnett/mcp-google-ads/issues/99)) ([4ce9c29](https://github.com/mharnett/mcp-google-ads/commit/4ce9c2989e863f0d5781a6e84061309f44f5bcd1))
* **errors:** auth-error hint names the Keychain item the server read ([#108](https://github.com/mharnett/mcp-google-ads/issues/108)) ([fd3b7fa](https://github.com/mharnett/mcp-google-ads/commit/fd3b7fa59a4a21b286e9307a6b9e65f8e7e21c86))
* label every edit with the Pacific claude-MM-DD-YY date; refuse long_headlines on DG create ([#102](https://github.com/mharnett/mcp-google-ads/issues/102)) ([e726785](https://github.com/mharnett/mcp-google-ads/commit/e726785a42da68929ddfdc50dc9cfde449af4f20))
* refuse unsafe GAQL inputs, repair create_page_feed, and test staging, remove_items and labels at the dispatch ([977285e](https://github.com/mharnett/mcp-google-ads/commit/977285ec5b1390d47aea96e66faa4dd6661f9532))
* refuse unsafe GAQL inputs, repair create_page_feed, test staging and labels at the dispatch ([#101](https://github.com/mharnett/mcp-google-ads/issues/101)) ([977285e](https://github.com/mharnett/mcp-google-ads/commit/977285ec5b1390d47aea96e66faa4dd6661f9532))

## [1.13.0](https://github.com/mharnett/mcp-google-ads/compare/v1.12.1...v1.13.0) (2026-11-13)


### Features

* add update_recommendation_subscriptions tool (auto-apply on/off) ([#86](https://github.com/mharnett/mcp-google-ads/issues/86)) ([9afea21](https://github.com/mharnett/mcp-google-ads/commit/9afea21793579d0652055e03345129379b616846))
* explicit SEARCH network settings and update_campaign_network_settings tool ([#85](https://github.com/mharnett/mcp-google-ads/issues/85)) ([b5625fc](https://github.com/mharnett/mcp-google-ads/commit/b5625fc900b2701ccd5799fb8deb6650a4967d1a))
* google_ads_update_recommendation_subscriptions tool ([9afea21](https://github.com/mharnett/mcp-google-ads/commit/9afea21793579d0652055e03345129379b616846))
* **lead-form:** qualifying questions, custom questions, webhook, validate_only ([#90](https://github.com/mharnett/mcp-google-ads/issues/90)) ([979647a](https://github.com/mharnett/mcp-google-ads/commit/979647ae6bd3861b718837622bb82f0116bf95fe))
* **update_ad_final_urls:** accept Demand Gen multi-asset ads ([#84](https://github.com/mharnett/mcp-google-ads/issues/84)) ([d72e5ec](https://github.com/mharnett/mcp-google-ads/commit/d72e5ecafc80a7a46defc42dc33594568dbf13f3))
* video targeting tools (languages, channel exclusions, topics/segments, custom audiences, lookalikes, inventory) ([#88](https://github.com/mharnett/mcp-google-ads/issues/88)) ([91dd43e](https://github.com/mharnett/mcp-google-ads/commit/91dd43e762d2f3af4839fb8153dd57dc32f5927a))


### Bug Fixes

* **bidding:** Max Clicks needs a CPC ceiling; refuse it on Demand Gen ([#95](https://github.com/mharnett/mcp-google-ads/issues/95)) ([550b627](https://github.com/mharnett/mcp-google-ads/commit/550b6272d934c1cc80c62fd1c22e7ad32e0aad2a))
* **create_campaign:** send campaign start and end dates as start_date_time/end_date_time ([#93](https://github.com/mharnett/mcp-google-ads/issues/93)) ([ee00099](https://github.com/mharnett/mcp-google-ads/commit/ee00099d0a3abc059d57c023dfcad82452d7c173))
* **create_campaign:** send start and end dates as start_date_time/end_date_time ([ee00099](https://github.com/mharnett/mcp-google-ads/commit/ee00099d0a3abc059d57c023dfcad82452d7c173))
* **create_lookalike_user_list:** send seeds as seed_user_list_ids ([#89](https://github.com/mharnett/mcp-google-ads/issues/89)) ([62e7bb9](https://github.com/mharnett/mcp-google-ads/commit/62e7bb9b7112ecc17826f70be7c4540cea736068))
* key recommendation subscription resource names by type name ([#87](https://github.com/mharnett/mcp-google-ads/issues/87)) ([efe0c59](https://github.com/mharnett/mcp-google-ads/commit/efe0c5967a5c25f1a00021054b25b641cc907d98))
* key recommendation subscription resource names by type name, not enum number ([efe0c59](https://github.com/mharnett/mcp-google-ads/commit/efe0c5967a5c25f1a00021054b25b641cc907d98))
* **lead-form:** refuse qualifying + custom question mix; document preset-text limit ([#91](https://github.com/mharnett/mcp-google-ads/issues/91)) ([34c6e2f](https://github.com/mharnett/mcp-google-ads/commit/34c6e2f8511242465e15f382dc446ff6f0112879))
* mark truncated top-level arrays in safeResponse ([#81](https://github.com/mharnett/mcp-google-ads/issues/81)) ([cab425f](https://github.com/mharnett/mcp-google-ads/commit/cab425fb8dfdbed390f495c7e637df13ef7640e0))
* post large-change override alerts to #drak-ops, not DM ([#83](https://github.com/mharnett/mcp-google-ads/issues/83)) ([d18c246](https://github.com/mharnett/mcp-google-ads/commit/d18c2469a133d0ff04e0b05970c1eb9f807a76cb))
* post large-change override alerts to #drak-ops, not Mark's DM ([d18c246](https://github.com/mharnett/mcp-google-ads/commit/d18c2469a133d0ff04e0b05970c1eb9f807a76cb))

## [1.12.1](https://github.com/mharnett/mcp-google-ads/compare/v1.12.0...v1.12.1) (2026-10-31)


### Miscellaneous Chores

* release 1.12.1 ([#79](https://github.com/mharnett/mcp-google-ads/issues/79)) ([853f48b](https://github.com/mharnett/mcp-google-ads/commit/853f48bb8029a316a13dd943e7e550ae4adfb455))

## [1.12.0](https://github.com/mharnett/mcp-google-ads/compare/v1.11.0...v1.12.0) (2026-10-29)


### Features

* add google_ads_link_asset_to_ad_group ([#72](https://github.com/mharnett/mcp-google-ads/issues/72)) ([940feb4](https://github.com/mharnett/mcp-google-ads/commit/940feb49a03a214e128db6b6f8e834140a7619b8))
* budget magnitude ceiling, expected_old guard and override log on writes ([#74](https://github.com/mharnett/mcp-google-ads/issues/74)) ([9bc8f64](https://github.com/mharnett/mcp-google-ads/commit/9bc8f643735e066e8864aa3472ac0d935e1bc317))
* keyword labelling in pause_keywords and apply_label ([#73](https://github.com/mharnett/mcp-google-ads/issues/73)) ([b2277f9](https://github.com/mharnett/mcp-google-ads/commit/b2277f9eb717b4e4f9ee5bee2c51a6fb954f0a51))
* never create or attach a lead form unless explicitly requested ([#66](https://github.com/mharnett/mcp-google-ads/issues/66)) ([db5f8a2](https://github.com/mharnett/mcp-google-ads/commit/db5f8a2eb13afd2e1710bb14fb3f20945228163d))


### Bug Fixes

* never filter dated performance metrics by current status ([#64](https://github.com/mharnett/mcp-google-ads/issues/64)) ([7e18494](https://github.com/mharnett/mcp-google-ads/commit/7e1849498c9ad14209d8068af0c33d4205a2e915))
* **rsa:** edit final_urls in place via AdService; enable/pause target live links only ([#67](https://github.com/mharnett/mcp-google-ads/issues/67)) ([baea812](https://github.com/mharnett/mcp-google-ads/commit/baea81285bb23b7799e162ae560844d75d24ed15))

## [1.11.0](https://github.com/mharnett/mcp-google-ads/compare/v1.10.0...v1.11.0) (2026-09-08)


### Features

* add google_ads_update_campaign_selective_optimization ([#47](https://github.com/mharnett/mcp-google-ads/issues/47)) ([034baac](https://github.com/mharnett/mcp-google-ads/commit/034baac2697c6ce0c1eeb8bb4a0c10741c70d11b))
* add google_ads_update_responsive_search_ad_text (in-place AdService edit) ([#44](https://github.com/mharnett/mcp-google-ads/issues/44)) ([d78dc7d](https://github.com/mharnett/mcp-google-ads/commit/d78dc7d45d854b3189d452c7f9f723659bc4f432))


### Bug Fixes

* **gaql:** backfill omitted BOOL leaves in google_ads_gaql_query results ([#46](https://github.com/mharnett/mcp-google-ads/issues/46)) ([2c76bf2](https://github.com/mharnett/mcp-google-ads/commit/2c76bf2d66a9d7276f1dcd5741f056bd305111e9))
* **get_client_context:** refuse to guess when multiple clients match a working directory ([#51](https://github.com/mharnett/mcp-google-ads/issues/51)) ([80b7934](https://github.com/mharnett/mcp-google-ads/commit/80b793414eb2b659f7a4c2d653b3799dd9f91b90))

## [1.10.0](https://github.com/mharnett/mcp-google-ads/compare/v1.9.0...v1.10.0) (2026-09-03)


### Features

* **assets:** add customer-level callout/structured-snippet/link tools ([#32](https://github.com/mharnett/mcp-google-ads/issues/32)) ([0edef8c](https://github.com/mharnett/mcp-google-ads/commit/0edef8c5dc09efb8617d84a12df3ec7c8f84ec8e))
* **scripts:** add git-history secret scanner for credential-hygiene audit ([#36](https://github.com/mharnett/mcp-google-ads/issues/36)) ([0d8be28](https://github.com/mharnett/mcp-google-ads/commit/0d8be28117dc3c3d55eec2ec574ec92e39ae47ac))
* **scripts:** add pass/fail verdict helper for privatize-or-scrub decision ([#39](https://github.com/mharnett/mcp-google-ads/issues/39)) ([d04c106](https://github.com/mharnett/mcp-google-ads/commit/d04c10613ec72cc313d846e9d672083901df1618))
* **scripts:** add verdict helper for a client asset-refresh Acceptance check ([#41](https://github.com/mharnett/mcp-google-ads/issues/41)) ([d60e02d](https://github.com/mharnett/mcp-google-ads/commit/d60e02dca9d7744c3ef1a938c51c5aac5f64ed2b))


### Bug Fixes

* **campaign:** set upgraded_targeting=false on DEMAND_GEN campaigns ([#38](https://github.com/mharnett/mcp-google-ads/issues/38)) ([a119d35](https://github.com/mharnett/mcp-google-ads/commit/a119d358782aac8a8ba3b2a05951088479cda861))
* **replaceSitelinkUrl:** skip asset links whose parent campaign/ad group is REMOVED ([#35](https://github.com/mharnett/mcp-google-ads/issues/35)) ([79ae0e3](https://github.com/mharnett/mcp-google-ads/commit/79ae0e3ec76a5403fee75c5c5d91617e4d294d18))
* **rsa:** clone-and-swap must not require path1/path2 on the clone ([#37](https://github.com/mharnett/mcp-google-ads/issues/37)) ([335e080](https://github.com/mharnett/mcp-google-ads/commit/335e0803a3a9a6fb34ae483bbb7a221b00b97e57))
* **scripts:** distinguish real history rewrite from ordinary merges ([#42](https://github.com/mharnett/mcp-google-ads/issues/42)) ([dc1c691](https://github.com/mharnett/mcp-google-ads/commit/dc1c691d72656e3d2ac180c9c3b1cc11d32096ab))

## [1.9.0](https://github.com/mharnett/mcp-google-ads/compare/v1.8.0...v1.9.0) (2026-08-01)


### Features

* add google_ads_update_campaign_ad_rotation tool ([#25](https://github.com/mharnett/mcp-google-ads/issues/25)) ([205c83e](https://github.com/mharnett/mcp-google-ads/commit/205c83e7466959a8069b7ee6fd97c41db475331d))
* add google_ads_update_video_ad_videos — ad-level VIDEO channel video management ([6a79491](https://github.com/mharnett/mcp-google-ads/commit/6a79491cd01623d6eb6938e35a963a1077fd3063))
* **bidding:** add magnitude-ceiling guard to updateCampaignBidding ([#29](https://github.com/mharnett/mcp-google-ads/issues/29)) ([1e63b65](https://github.com/mharnett/mcp-google-ads/commit/1e63b65250c90b6962665bdf6e38958292323e00))
* **demand-gen:** support video_asset_ids on DG multi-asset ad creation ([#27](https://github.com/mharnett/mcp-google-ads/issues/27)) ([5c8a68b](https://github.com/mharnett/mcp-google-ads/commit/5c8a68bd346df3193e0febd0a9f359eda409228c))
* **gaql:** warn on campaign_shared_set queries without an ENABLED filter ([f548b9f](https://github.com/mharnett/mcp-google-ads/commit/f548b9fd60ad0b8fe60cc76ae9b2654007498fa5))
* **gaql:** warn when campaign_shared_set is queried without an ENABLED filter ([895c7ae](https://github.com/mharnett/mcp-google-ads/commit/895c7aede55cbbbff978e5e8e0361c09ecec27ba))
* google_ads_update_video_ad_videos — ad-level VIDEO channel video management ([b3b7dab](https://github.com/mharnett/mcp-google-ads/commit/b3b7dab85a178e376171e0fe4bb2370bb8add71b))
* **guards:** canonical claude-MM-DD-YY[-desc] audit-label format ([#22](https://github.com/mharnett/mcp-google-ads/issues/22)) ([a3d075c](https://github.com/mharnett/mcp-google-ads/commit/a3d075c5776c2f656aaa6390937b75f1496e04ea))
* **labels:** thread label_descriptor into the auto claude label ([#23](https://github.com/mharnett/mcp-google-ads/issues/23)) ([6241206](https://github.com/mharnett/mcp-google-ads/commit/62412060fd0d0e361cdcc9471d05b00cfb671f55))


### Bug Fixes

* **bidding:** block silent portfolio-strategy detach, add explicit detach tool ([#26](https://github.com/mharnett/mcp-google-ads/issues/26)) ([f2e1c24](https://github.com/mharnett/mcp-google-ads/commit/f2e1c2464393ea2da3e8417b76fd318e72ce1654))
* **bidding:** correct BIDDING_TYPE_ENUM_TO_NAME against real BiddingStrategyType enum ([91ff035](https://github.com/mharnett/mcp-google-ads/commit/91ff035fdffaf4ed714c3baa21b3652d0969e270))
* **bidding:** stop update_campaign_bidding silently no-opping target-less MaxConv/MCV switches ([#24](https://github.com/mharnett/mcp-google-ads/issues/24)) ([04cce8b](https://github.com/mharnett/mcp-google-ads/commit/04cce8b3d7d0c500be326dc8e5cfd8819cdd9ed1))
* **geo:** force positive_geo_target_type=PRESENCE on campaign creation ([#28](https://github.com/mharnett/mcp-google-ads/issues/28)) ([7d0b090](https://github.com/mharnett/mcp-google-ads/commit/7d0b0901587755241f27e668a795740ece04ca14))
* uniform return shape for updateVideoAdVideos no-op path (TS18048) ([70aa59c](https://github.com/mharnett/mcp-google-ads/commit/70aa59cd7fd56bdc51d8e9b5e3e436fe66288987))

## [1.8.0](https://github.com/mharnett/mcp-google-ads/compare/v1.7.0...v1.8.0) (2026-07-12)


### Features

* **dg-ad:** support ad.name at creation (create tool) ([12b2087](https://github.com/mharnett/mcp-google-ads/commit/12b20871656793cfe1f444676a4dfaf9f1c791fb))


### Bug Fixes

* **ci:** pass EMBEDDED_* to the npm publish step ([8891a16](https://github.com/mharnett/mcp-google-ads/commit/8891a16546d8f08aec6b2ef0954827b9b21dce8d))
* **ci:** pass EMBEDDED_* to the npm publish step ([638e2ff](https://github.com/mharnett/mcp-google-ads/commit/638e2ff43542e482d6dab7e1c183b75dd33093bc))
* **ci:** pin npm@11 for OIDC publish (npm@latest=12 dropped Node 20) ([32dd7c7](https://github.com/mharnett/mcp-google-ads/commit/32dd7c7c6c6dc81ec871afcc0353f203698f237d))
* **ci:** pin npm@11 for OIDC publish (npm@latest=12 dropped Node 20) ([c00fbea](https://github.com/mharnett/mcp-google-ads/commit/c00fbeacd7469fb779b2b64915d7c0a21d485669))
* **dg-ad:** correct numeric-ID resolver + document multi-asset immutability ([f371496](https://github.com/mharnett/mcp-google-ads/commit/f3714969d5d4276bfc83e67a17759f2b2f2d4d20))
* **dg-ad:** correct numeric-ID resolver + document multi-asset immutability ([36a7b67](https://github.com/mharnett/mcp-google-ads/commit/36a7b671f6723a22b08abe57d6c7fafb4c211cc7))

## [1.7.0](https://github.com/mharnett/mcp-google-ads/compare/v1.6.0...v1.7.0) (2026-07-08)


### Features

* **oauth:** publishable PKCE refresh-token flow + scope-from-config (decouple pilot) ([#13](https://github.com/mharnett/mcp-google-ads/issues/13)) ([ae28883](https://github.com/mharnett/mcp-google-ads/commit/ae28883d91ce2b12ac6b635c02a025bc66e83f1e))
* **rsa:** skip length check for countdown / IF-function fields ([4a635df](https://github.com/mharnett/mcp-google-ads/commit/4a635df64d042f7b43f183b2650e639c3f03fce0))


### Bug Fixes

* create_responsive_search_ad now applies caller-supplied labels ([#12](https://github.com/mharnett/mcp-google-ads/issues/12)) ([b992395](https://github.com/mharnett/mcp-google-ads/commit/b9923959193a9aeaf41dea9346dc83dab0b681da))
* **critical:** use TimeoutStrategy.Aggressive to actually abort hung requests ([d641206](https://github.com/mharnett/mcp-google-ads/commit/d6412062e0dce447e23280ea2da200c7dd6afe21))
* **dg:** gate update_demand_gen tool as write + sync stale fixtures ([aeaf6f3](https://github.com/mharnett/mcp-google-ads/commit/aeaf6f368788be64171835506e78cf5189d7cbde))
* Remove long_headlines from update payload (API doesn't support updating) ([4b85a39](https://github.com/mharnett/mcp-google-ads/commit/4b85a3957a08fc72140ce2c77c14a21420773b9f))
* resolve import and export issues from cascade failure ([0f29924](https://github.com/mharnett/mcp-google-ads/commit/0f29924cb310b1e389d571224db633b10fed4d19))
* **rsa:** count LOCATION insertion by default text, not literal length ([69e101f](https://github.com/mharnett/mcp-google-ads/commit/69e101fe2fcb2d3a9c345326e6adc8312ad81a98))

## [1.6.0](https://github.com/mharnett/mcp-google-ads/compare/v1.4.4...v1.6.0) (2026-05-27)


### Features

* add experiment lifecycle tools + fix arm batching and schedule/end/promote API calls ([cc6cf6c](https://github.com/mharnett/mcp-google-ads/commit/cc6cf6c85c8c16eea569ce2946320ada8697bb98))
* add rename_ad_group and link_asset_to_campaign tools ([02297de](https://github.com/mharnett/mcp-google-ads/commit/02297de3c1196c8f6b6493212e5f23f769c9fa95))
* add update_ad_asset_automation tool for Demand Gen opt-outs ([bbd09b4](https://github.com/mharnett/mcp-google-ads/commit/bbd09b41967d4d015c7d5134f9abd4f539d34f22))
* auto opt-out new Demand Gen ads from auto-video and adaptive layouts ([7ebfbc3](https://github.com/mharnett/mcp-google-ads/commit/7ebfbc31c5ac23ab1647a5325d1d7e1cba258fa3))


### Bug Fixes

* add list_experiments and get_experiment to READ_TOOLS fixture; add experiment builder ([cf96a97](https://github.com/mharnett/mcp-google-ads/commit/cf96a97c4264a8802b46a0874ef49220d8a60d77))
* atomic portfolio-strategy detach when breaking shared budgets ([874cd47](https://github.com/mharnett/mcp-google-ads/commit/874cd47766952d09eed60b8cbac915be1c5fd32a))


### Miscellaneous Chores

* bootstrap release-please at 1.6.0 ([c452f99](https://github.com/mharnett/mcp-google-ads/commit/c452f99b235ba2200052c29fe39726595fab58a3))

## [Unreleased]

### Added
- **`google_ads_create_lead_form_asset`**: create a Google LeadFormAsset (the
  Google equivalent of a Meta Lead Gen Form). v1 supports standard fields
  only (FULL_NAME, EMAIL, WORK_EMAIL, PHONE_NUMBER, COMPANY_NAME, JOB_TITLE,
  etc.); custom questions, qualifying questions, and CRM `delivery_methods`
  (webhook for real-time lead sync to Pardot/HubSpot/Salesforce) are NOT yet
  supported — until they ship in a v2, leads must be downloaded as CSV from
  the Google Ads UI (Tools > Lead form submissions) or routed via Zapier.
  Validates required fields, enum membership, and Google's character limits
  (business_name ≤25, headline ≤30, description ≤200, etc.) before the API
  call. Auto-labels the created asset.
- **`google_ads_link_asset_to_campaign`**: extended `field_type` enum to
  include `LEAD_FORM`, allowing newly-created lead form assets to be linked
  to Demand Gen / Search campaigns.

## [1.4.5] - 2026-04-23

### Added
- **`google_ads_enable_keywords`**: flip paused keywords (ad group criteria)
  to ENABLED by criterion resource name. Mirrors the existing
  `pause_keywords` tool for the reverse direction, which `enable_items`
  doesn't cover (that tool only handles campaigns, ad groups, and ads).
  Auto-applies today's `Claude-MM-DD-YY` label and accepts optional custom
  labels for audit-trail discoverability, matching `enable_items` behavior.

## [1.4.4] - 2026-04-18

_(v1.4.3 was a stale pre-existing git tag; bumped past it.)_

### Added
- **`google_ads_create_sitelink`**: atomic sitelink Asset creation with
  `link_text` + `final_urls` + optional paired descriptions. Dry-run default.
- **`google_ads_replace_sitelink_url`**: create-new + re-link-everywhere +
  remove-old workflow for fixing broken sitelink URLs. Needed because
  `Asset.final_urls` is immutable on sitelinks -- `update_asset_urls` returns
  "The field cannot be set". Preserves `link_text` and descriptions from the
  old asset unless overridden. Dry-run default. Old Asset is preserved, only
  its ENABLED links are migrated.

### Fixed
- **`pauseAssetLinks` enum bug.** `AssetLinkStatus` is
  `UNSPECIFIED=0, UNKNOWN=1, ENABLED=2, REMOVED=3, PAUSED=4`. The old code set
  status to `2` intending PAUSED, which was actually ENABLED -- silent no-op.
  Now uses `enums.AssetLinkStatus.PAUSED` directly, with a regression guard
  test asserting the library values.

## [1.4.2] - 2026-04-18

### Added
- **`mcp-google-ads-doctor` now checks npm for a newer version.** New check
  queries `registry.npmjs.org/mcp-google-ads/latest` with a 5s timeout, compares
  against the installed version, and emits: pass when matched, warn with
  upgrade instructions when a newer version exists, warn when the registry is
  unreachable (never fail — offline use must still work). Closes the gap where
  alpha testers stayed on 1.3.0 for weeks without knowing a fix shipped. The
  fetcher is injectable for tests (4 new cases: up-to-date, outdated, network
  error, dev build ahead of latest).

### Changed
- **Bumped `__minimumSafeVersion` from `1.0.5` to `1.4.1`.** Every release
  before 1.4.1 crashes Claude Desktop on first launch (dotenv tip on stdout,
  #2). Running any 1.x before 1.4.1 now prints a deprecation warning to stderr
  at startup. New convention: bump this on every patch that fixes a critical
  transport-breaker.
- **Deprecated 1.3.0 and 1.4.0 on npm** with a pointer to 1.4.1. Anyone
  installing those versions now sees an upgrade warning from npm itself.

## [1.4.1] - 2026-04-18

### Fixed
- **dotenv tip line was contaminating stdout and breaking Claude Desktop on
  first launch.** Since dotenv v17, `config()` prints a `[dotenv@...] injecting
  env ... tip: ...` line to stdout (via `console.log`) unless `{ quiet: true }`
  is passed. stdout is reserved for MCP JSON-RPC, so that single line caused
  an `unrecognized_keys` / JSON parse error on every fresh install. Reported
  externally during alpha onboarding (gear emoji rendered as `◇` in some
  terminals). Fix: pass `{ quiet: true }` to the dotenv call in `src/index.ts`.
  New regression test `src/stdout-cleanliness.test.ts` spawns the bin with
  stripped credentials and asserts every non-empty line on stdout parses as
  JSON. Suite audit confirmed the other 6 marketing-suite packages do not
  import dotenv and are unaffected. Refs #2.

## [1.4.0] - 2026-04-18

### Changed (BREAKING for write users)
- **Read-only by default.** Mutating tools (`create_*`, `update_*`, `pause_*`,
  `enable_*`, `remove_*`, `apply_label`, `link_*`, `unlink_*`, plus all negative
  keyword writes) are hidden from the tool list and refused at call time unless
  `GOOGLE_ADS_MCP_WRITE=true` is set in the MCP server environment.
  Motivation: on 2026-04-17 a casual Slack request activated a live campaign
  with zero friction. Write-by-default is a foot-gun; end users cannot be
  expected to wire up permission gates. All 24 mutating tools now go through
  a single gate (`src/writeGate.ts`) with unit coverage that asserts every
  registered tool is classified as READ or WRITE (drift alarm on new tools).
- Read tools (`list_*`, `get_*`, `*_performance`, `gaql_query`, `validate_ad`,
  `search_term_*`, `keyword_volume`, `list_conversion_actions`) are unchanged.

## [1.3.0] - 2026-04-17

### Added
- **`mcp-google-ads-install` CLI** — writes the Claude Desktop config entry so
  non-technical users never hand-edit `claude_desktop_config.json`. Creates
  the file if missing, preserves sibling MCPs and unrelated top-level keys,
  refuses to clobber invalid JSON, idempotent. Accepts `--customer-id` to
  pin the account ID into the config (skips auth picker later). 9 tests
  cover fresh-create, nested-directory create, preserve-siblings, idempotency,
  update-existing, and corrupt-JSON refusal.
- **`mcp-google-ads-doctor` CLI** — runs a diagnostic check sequence against
  local state and prints pass/fail/warn per check with actionable next steps.
  Covers: Node version, Claude Desktop config presence + validity + registration,
  credentials file presence + required fields, and **MCC-terminal-selection
  warning** (flags when `customer_id === mcc_customer_id`, which is the exact
  foot-gun Kellie hit). Collect-all semantics — every check runs regardless of
  earlier failures. Exit code reflects whether any check failed. 9 tests cover
  each check's pass and fail path.
- **`./install-cli` and `./doctor-cli` subpath exports** for downstream stubs.

## [1.2.5] - 2026-04-17

### Added
- **`./auth-cli` subpath export.** Downstream packages (notably the new
  `mcp-google-ads-auth` stub) can now `import { run } from "mcp-google-ads/auth-cli"`
  to invoke the OAuth helper programmatically. Complements the existing `.`
  root export.

## [1.2.4] - 2026-04-17

### Changed
- **Account picker now forces drill-down past MCCs** so users can't accidentally
  terminate their selection on a Manager account. Top level shows direct-access
  leaves plus a "pick an MCC" entry for each MCC with enumerated children;
  selecting an MCC opens a second picker showing only its leaf clients.
  Previously the one-flat-list picker let users pick an MCC terminally, which
  most tools can't operate on — we hit this in production (user picked a
  client's MCC instead of its child account).
- **Single-account auto-select now refuses MCCs.** If the only accessible
  account is a Manager, the CLI errors out with a clear message instead of
  silently picking the wrong thing.

### Added
- **`scripts/check-embedded.mjs` gates `npm publish`.** `prepublishOnly` now
  aborts if `EMBEDDED_CLIENT_ID / CLIENT_SECRET / DEVELOPER_TOKEN` aren't in
  env. Prevents a repeat of the v1.2.1 mistake where a plain `npm publish`
  from a shell without the release script shipped a credential-less build.
  Correct publishes still work via `scripts/release.sh`.

## [1.2.3] - 2026-04-17

### Fixed
- **Logger wrote to stdout under Claude Desktop, corrupting the MCP JSON-RPC
  stream.** The pino destination was gated on `process.stderr.isTTY`; when
  Claude Desktop launched the server as a subprocess, stderr was a pipe (not
  a TTY), the transport config was skipped, and pino defaulted to stdout.
  Claude Desktop's zod validator rejected every message with an
  `unrecognized_keys: level, time, pid, hostname, msg` schema error and the
  MCP showed disconnected. Now `pino.destination(2)` is passed unconditionally
  as the second arg so every run path ends up on stderr. Added a regression
  test that spawns a subprocess with piped stderr and asserts stdout is empty.

## [1.2.2] - 2026-04-17

### Fixed
- Re-release of 1.2.1 through `scripts/release.sh` so embedded OAuth client ID,
  client secret, and developer token are baked into `dist/embedded-secrets.js`
  at publish time. 1.2.1 was published via plain `npm publish` and shipped
  without embedded credentials, causing `mcp-google-ads-auth` to refuse to
  start with "This build of mcp-google-ads was published without embedded
  OAuth credentials." Users should upgrade to 1.2.2.

## [1.2.1] - 2026-04-17

### Fixed
- **`mcp-google-ads-auth` silently exited when invoked via npx / npm `.bin` symlink.**
  The entrypoint guard compared `process.argv[1]` (symlink path like
  `.bin/mcp-google-ads-auth`) to `import.meta.url` (resolved real path to
  `dist/auth-cli.js`), so `isMain` evaluated false and `run()` never executed —
  no browser opened, no error printed. Now compares `fs.realpathSync` of both
  sides. Added regression test that invokes `dist/auth-cli.js` via a symlink.

## [1.2.0] - 2026-04-17

### Added
- **Demand Gen campaign creation end-to-end.** Narrow DG v1; Display / Video /
  Performance Max remain in `backlog/`.
- `google_ads_create_campaign` extended with:
  - `channel_type`: "SEARCH" (default) | "DEMAND_GEN"
  - `bidding_strategy`: "MANUAL_CPC" | "MAXIMIZE_CLICKS" | "MAXIMIZE_CONVERSIONS" | "TARGET_CPA"
  - `target_cpa`, `target_cpc_cap` (dollars)
  - `geo_target_ids[]`, `language_id` (default "1000" = English)
  - `start_date`, `end_date` (YYYY-MM-DD)
- `google_ads_create_ad_group` extended with `type`: "SEARCH_STANDARD" (default)
  or "DEMAND_GEN_MULTI_ASSET_AD_GROUP" (routes through `mutateResources` because
  the v23 client enum map is missing the DG value).
- New tool **`google_ads_create_image_asset`** — upload a PNG/JPG/GIF image
  asset for use in Demand Gen ads. Validates mime type (magic bytes), size
  (≤5 MB), and minimum dimensions (600×314). Accepts either `file_path` or
  `base64_data`. Auto-labels the created asset.
- New tool **`google_ads_create_demand_gen_multi_asset_ad`** — create a DG
  multi-asset ad (PAUSED). Validates headlines ≤40 chars / long_headlines ≤90 /
  descriptions ≤90 and count caps (≤5 each) before the API call. Fails fast if
  the ad_group isn't a DG ad group. Auto-labels the created ad.

### Changed
- Back-compat preserved: existing `google_ads_create_campaign({name, daily_budget})`
  calls still produce the same SEARCH + MANUAL_CPC shape as v1.1.
- Back-compat preserved: existing `google_ads_create_ad_group({name, campaign_id})`
  calls still produce the same SEARCH_STANDARD ad group.

### Internal
- Pure payload/validation logic extracted to `campaignBuilder.ts`,
  `adGroupBuilder.ts`, `imageAsset.ts`, `validateDemandGenAd.ts` for unit
  testing without a live Google Ads client.
- Full test suite: 274 passed + 8 skipped (baseline was 231 + 8).

## [1.0.13] - 2026-04-04

### Security
- Error responses now pass through `safeResponse` to prevent oversized error payloads
- `safeResponse` deep-clones before truncation to avoid mutating original data

### Fixed
- Budget unit documentation clarified (dollars, not microcurrency) in tool descriptions

## [1.0.9] - 2026-04-09

### Added
- Published to npm
- CLI flags (--help, --version)
- SIGTERM/SIGINT graceful shutdown
- Env var trimming and validation

### Security
- GAQL injection fix in query parameters
- All logging to stderr (stdout reserved for MCP protocol)
- Auth errors not retried (fail fast on 401/403)
