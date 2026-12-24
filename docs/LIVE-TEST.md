# Phase 4 live test: Mergo

**Result: passed.** One real send to 3 authorised test addresses. No Candidate address was used, and nothing was resent.

| | |
|---|---|
| Date | 24 December 2026 |
| Sending account | The project owner's Google account, with Mergo installed |
| Mergo plan | Free (assumed; not confirmed) |
| Emails used | 4: 1 "Send a test email to myself" and 3 campaign emails |
| Recipients | 3 authorised test inboxes. The real addresses are kept out of this repository and appear here only as A, B and C. |
| Data | Values of 3 fictional Candidates from `src/data/fictional-candidates.js` |
| Template | Programme introduction |

The test files (test sheet, subject, body, Mergo's result sheet) are in the local `exports/` folder. Git ignores it, so they are never committed.

## Recipients sent to

| Inbox | Kind | Name | Course | Passing Year | College |
|---|---|---|---|---|---|
| A | Personal Gmail | Aarav Sharma | BTech | 2025 | Northfield Institute of Technology |
| B | Azisly Google Workspace | Kabir Iyer | PGDM | 2026 | *your college* (empty College, so the fallback) |
| C | Personal Gmail | Ananya Joshi | MBA | 2025 | Lakeview College of Commerce |

The sheet held exactly these 3 rows and the headers `Email | Name | Course | Passing Year | College`. The app's check against the preview passed for all 3 rows before the send.

## Steps and checks

| Step | What was done | Result |
|---|---|---|
| 1. Sheet | Imported the test .xlsx into a new Google Sheet | Pass. Headers, 3 rows and values exactly as above. Passing Year stayed as text. |
| 2. Gmail draft | Pasted the subject and the formatted body into a new draft | Pass. Merge tags intact; paragraphs, bulleted list, line break and italic footer kept. |
| 3. Mergo test | Mail Merge, selected the draft, Email Column = `Email`, then **More actions → Send a test email to myself** | Pass. Personalised with the row's values; no `{{…}}` left; formatting as in the draft. |
| 4. Send | **SEND EMAILS** to the 3 rows | Pass. 3 of 3 delivered. A and B arrived in Primary; C arrived in **Spam**. Mergo wrote `SENT` for every row. |
| 5. Results | **File → Download → Microsoft Excel (.xlsx)** | Pass. A file with a Merge status column. |
| 6. Import | App: created the same campaign, recorded a test sheet for the 3 addresses, uploaded Mergo's file in "Import Mergo's results" | Pass. Matched 3 of 3, Merge status `SENT` ×3 shown as written, no flags. The status stayed Ready (never "Sent"). |

## Personalisation and formatting

- Subject: `{{Name}}, an introduction to Azisly for {{Course}} students`. Each inbox got its own name and course, for example "Aarav Sharma, an introduction to Azisly for BTech students".
- Body: `{{Name}}`, `{{Course}}`, `{{Passing Year}}` and `{{College}}` were all replaced. Inbox B showed the fallback "your college". No tags were left over.
- Formatting copied from the app into Gmail and survived Mergo: paragraphs, a 3-item bulleted list, a line break after "Best regards,", and the italic unsubscribe note.

## Result reconciliation

Mergo's file, read with the app's own import code (`readResultWorkbook`, `readResultSheet`, `reconcileResults`):

| Row | Inbox | Merge status | Merge date |
|---|---|---|---|
| 2 | A | `SENT` | not written |
| 3 | B | `SENT` | not written |
| 4 | C | `SENT` | not written |

Missing 0 · Not in the export 0 · Duplicates 0 · Status counts `{ "SENT": 3 }`. The app showed the same result. `tests/mergo.test.js` has a regression test with this exact file shape, using fictional addresses.

## Findings

1. **Merge status value observed: `SENT`**, in capitals. The app shows it exactly as written and does not map it.
2. **Mergo wrote no "Merge date" column** in this test, although its help center lists the column as reserved. The app treats Merge date as optional and shows "–".
3. **Google Sheets adds empty rows** (about 1,000) to the downloaded .xlsx. The import skips them.
4. **Deliverability:** 1 of 3 emails went to Spam. That is expected from a personal or new sender doing a mail merge. Before any real campaign: send from an Azisly domain account with SPF, DKIM and DMARC set up, warm the account up gradually, and keep Mergo's daily limits in mind.
5. **Free plan:** 4 emails were used. Real campaigns need a plan whose per-campaign and daily limits cover the audience size.
