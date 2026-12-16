// Fixture for program-audit-draft.test.mjs: never run, never deployed.
// Every non-comment line below is a call the read-only scan must flag.
// The test asserts each line is caught on its own.
campaign.pause();
campaign.enable();
keyword.remove();
recommendation.apply();
campaign.bidding().setStrategy('MANUAL_CPC');
adGroup.urls().setFinalUrl('https://example.com');
var op = AdsApp.newCampaignBuilder();
var kw = adGroup.newKeywordBuilder().withText('x').build();
AdsApp.mutate({ campaignOperation: {} });
AdsApp.mutateAll([]);
var m = MutateOperation;
campaign.addNegativeKeyword('free');
campaign.createNegativeKeyword('free');
campaign.applyLabel('x');
campaign.excludeLocation(2840);
AdsApp.createLabel('x');
AdsApp.bulkUploads().newCsvUpload([]);
UrlFetchApp.fetch('https://example.com', { method: 'post' });
MailApp.sendEmail('a@example.com', 's', 'b');
GmailApp.sendEmail('a@example.com', 's', 'b');
SpreadsheetApp.openByUrl('https://example.com').appendRow([1]);
DriveApp.createFile('x', 'y');
eval('campaign.pause()');
var f = Function('return 1');
campaign['pause']();
