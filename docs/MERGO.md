# Mergo integration: verified approach

Checked on 2026-12-24 against Mergo's official pages. Anything the pages did not state is marked **not documented**. This tool does not rely on anything not documented.

## What Mergo is

Mergo Mail Merge is a Google Workspace add-on. It runs inside Google Sheets, Gmail and Docs. You keep the recipient list in a Google Sheet and the email in a Gmail draft. Mergo sends the email from your own Gmail account. ([mergo.app](https://mergo.app/), [Marketplace listing](https://workspace.google.com/marketplace/app/mergo_mail_merge/91302273949))

## What the documentation confirms

| Topic | Fact | Source |
|---|---|---|
| Recipient list | First row holds headers. The sheet needs at least one email column, chosen in the Mergo sidebar under "Email Column". | [article 44](https://help.mergo.app/article/44-send-email-campaigns-from-sheets) |
| Reserved columns | Mergo writes **"Merge status"** and **"Merge date"** into the sheet. Don't rename or reuse those headers. | [article 51](https://help.mergo.app/article/51-common-problems-with-markers-or-merge-tags) |
| Merge tags | The header label in double braces, for example `{{First Name}}`. **Case- and space-sensitive**: `{{First name}}` or `{{FirstName}}` merge nothing. Avoid numeric headers and extra spaces. | [article 24](https://help.mergo.app/article/24-mergetags), [article 51](https://help.mergo.app/article/51-common-problems-with-markers-or-merge-tags) |
| Sidebar steps | Open the add-on from the side panel, then **Mail Merge**. Choose **Select a Gmail draft** (Mergo selects your newest draft automatically). Set **Email Column**. Optional **Sender Name**. Then **SEND EMAILS**. | [article 44](https://help.mergo.app/article/44-send-email-campaigns-from-sheets) |
| Test email | **More actions → Send a test email to myself** sends a real test using one row. Each test uses one unit of quota. "View draft" previews the template. | [article 37](https://help.mergo.app/article/37-view-draft-and-send-test-email) |
| Tracking | Opens, clicks, replies and bounces appear in a "Campaign tracking report" in the Mergo sidebar. It refreshes hourly or on Refresh. | [article 42](https://help.mergo.app/article/42-how-to-track-your-campaign) |
| Daily volume | "Send up to 2,000 emails per day, depending on your Google account, Mergo plan and available quota." | [mergo.app](https://mergo.app/) |
| Scheduling, follow-ups | Premium features, Sheets only. | [article 63](https://help.mergo.app/article/63-schedule-your-email-campaigns), [article 43](https://help.mergo.app/article/43-easily-send-follow-ups) |

## Not documented, so not used

- **No API.** Mergo's help center says it ["doesn't have a dedicated API"](https://help.mergo.app/article/174-does-mergo-have-an-api) (checked 28 December 2026). We found no webhook or Zapier integration either. An outside app cannot start a Mergo campaign or read its results. This tool will **not** try to automate Mergo.
- **Importing Excel (.xlsx) or CSV straight into Mergo.** The Marketplace listing mentions Excel and CSV, but the help center describes only Google Sheets. The supported path is therefore: open the .xlsx in Google Sheets, then run Mergo there.
- **The values Mergo writes in "Merge status", and the format of "Merge date".** The app shows both exactly as written and never maps them to statuses of its own. The live test saw `SENT` and no Merge date column (see below).
- **Exporting the tracking report** (opens, clicks, bounces). Those numbers stay in Mergo. This tool will not show them.
- **Unsubscribe link behaviour, and whether Mergo skips people who opted out earlier.** The Marketplace listing mentions an unsubscribe link, but the help center pages we read don't describe it. To be checked in the live test.
- **Whether Mergo skips rows it already sent.** To be safe, use a fresh sheet for every campaign.
- **Per-plan quotas.** The pricing page did not load. The Marketplace listing says the free plan allows up to 30 emails per campaign. Gmail's own limits also apply: about 2,000 emails a day for most Google Workspace accounts ([Google](https://support.google.com/mail/answer/12921167)).

## Observed in the live test (24 Dec 2026, free plan)

Details are in [LIVE-TEST.md](LIVE-TEST.md).

- Merge status after sending: `SENT`, in capitals. All 3 rows had it, including the one that landed in Spam, so it does not show inbox delivery.
- No "Merge date" column was written.
- The .xlsx downloaded from Google Sheets contains about 1,000 empty rows. The import skips them.
- Formatting pasted into the Gmail draft (paragraphs, list, line break, italics) arrived intact.
- 1 of 3 test emails landed in Spam.

## How this tool fits Mergo

```
Azisly MIS Campaigns                     Google Workspace (manual, by the admin)
─────────────────────                    ───────────────────────────────────────
Candidates → Campaign → Review
        │
        ▼
Export "<campaign>.xlsx"  ─────────────▶ 1. Open the file in Google Sheets
  headers: Email | Name | Course |       2. Gmail: new draft; paste Subject and Body
           Passing Year | College           (the {{…}} tags match the headers exactly)
Copy Subject / Copy Body  ─────────────▶ 3. Sheets: side panel → Mergo → Mail Merge;
                                            Select a Gmail draft; Email Column = "Email"
                                         4. More actions → Send a test email to myself
                                         5. SEND EMAILS (or schedule)
                                                 │
Import results  ◀──────────────────────── 6. File → Download → .xlsx
  reads "Merge status" / "Merge date"         (now includes Mergo's columns)
  verbatim, per recipient
```

Design rules that follow from the docs:

1. **The tag names in the app are the sheet headers.** The variables `{{Name}}`, `{{Course}}`, `{{Passing Year}}` and `{{College}}` are exactly the export headers. A body written in the app therefore works in the Gmail draft unchanged. Because Mergo tags are case- and space-sensitive, the app refuses any tag that isn't one of these four.
2. **Exports never contain "Merge status" or "Merge date".** Mergo writes those columns itself.
3. **Empty values:** what Mergo does with an empty cell is not documented. So the app writes the configured fallback (for example "your college") into empty College cells. The sheet then holds exactly what the preview shows. Name, Course and Passing Year are mandatory in the MIS, so they are never empty.
4. **Test sends:** Test campaigns can only make this export, never the recipient one. It is a separate test export that can only contain up to 3 addresses the admin typed in. Candidate rows are never added to it.
5. **Volume:** the app warns when an export has more than 500 rows, and points to the quota. It does not split files: two sheets for one campaign make double sending more likely. Splitting can be added later if the plan quota needs it.
6. **No repeat sending:** after export, a campaign is locked as Exported. Exporting again needs an explicit confirmation, and every export is recorded.
7. **Opt-outs:** the app keeps an opt-out list for all campaigns, saved in the browser. Its addresses are removed from every export. The admin adds people who unsubscribed in Mergo, because the docs show no automatic way to bring them back.
8. **Results:** only "Merge status" and "Merge date", imported from the downloaded sheet, appear as results. They are labelled as reported by Mergo. Nothing is simulated.

9. **Formula injection:** a cell that starts with `=`, `+`, `-`, `@`, tab or carriage return (or their full-width forms) gets a leading `'`, so Google Sheets shows it as text. A Mail ID that starts with one of those characters is left out. Every cell is written as text, never as a formula.
10. **Exported is not Sent:** a campaign never gets a "Sent" status. Exported means only that a spreadsheet was downloaded.

## Development safety

- Prototype Candidates use `@example.com`, a domain reserved for documentation that delivers to no one.
- The only real send is the Phase 4 live test: at most 3 addresses, explicitly authorised by you, using the app's test spreadsheet. Test addresses are typed into the app and saved only in that browser. They are never in the code, tests or git history.
- No credentials are stored in this repository. Mergo uses the admin's own Google sign-in.
