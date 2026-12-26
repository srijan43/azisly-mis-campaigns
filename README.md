# Azisly MIS · Campaigns (prototype)

A standalone prototype of a Bulk Email Campaign tool for Azisly MIS. Admins pick Candidates by Course and Passing Year, write a personalised email, and hand it to **Mergo Mail Merge** (a Google Sheets and Gmail add-on) as a recipient spreadsheet.

- This is separate from the official Azisly MIS, which this project does not change.
- All Candidate data here is **fictional** and uses `@example.com` addresses, which deliver to no one.
- Mergo has no documented API, so this tool does not send email. It prepares the spreadsheet and text, and the admin runs Mergo. See [docs/MERGO.md](docs/MERGO.md).

## Run

Needs Node.js 20.19 or newer.

```bash
npm install
npm run dev      # http://localhost:5174
npm test         # unit tests
npm run test:e2e # builds, then clicks through the app in Chromium (Playwright)
npm run build    # production build in dist/
```

If Playwright says its browser is missing, run `npx playwright install chromium` once.

## Using it (Phase 2)

1. **Audience → Import Candidates**: upload an .xlsx in the Azisly MIS template format. This works with the MIS template and with the MIS "Download filtered list" export. Every row is cleaned with the official MIS rules. The summary shows rows read, imported, rows that need fixing, duplicates and auto-corrected cells. Rows that are not imported are listed with the reason.
   - **Try sample file** imports 14 messy fictional rows, which show every outcome.
   - **Load 50 fictional Candidates** adds the demo data set.
2. **Filter**: Course and Passing Out Year are multi-select. Options within a filter combine with OR; filters combine with each other, and with search, using AND. Search covers name, Mail ID, phone and college.
3. **Select**: tick rows; tick the header to select the page; use **Select all N matching** to select every match on every page. The selection stays when you change page or filters.
4. **Create Campaign** passes the selected Candidates, with duplicate Mail IDs and phones removed, to the Campaign builder.

Candidates are saved in this browser's LocalStorage. The same Mail ID or phone is never stored twice. **Clear all Candidates from this browser** removes them.

## Using it (Phase 3)

1. **Create Campaign** on Audience opens a new Draft campaign in the **Campaign builder**, with a snapshot of the selected recipients.
2. **Content**:
   - Name the campaign, and start from one of three starter templates (Programme introduction, Career opportunity, Programme invitation), or write your own.
   - Edit the subject and the rich-text body. Click a variable (`{{Name}}`, `{{Course}}`, `{{Passing Year}}`, `{{College}}`) to insert it at the cursor.
   - Set the text shown when a Candidate has no College.
3. **Live preview** (right): the personalised subject and body for each recipient. Use ‹ › to move between recipients. Highlights show merged values, fallback text, empty values and unsupported variables.
4. **Recipients**: shows the count, the Audience filters used and a breakdown by Course and year. Search, preview or remove recipients, and restore the ones you removed.
5. **Review**: campaign details and a validation checklist. **Mark as Ready** is enabled only when there are no errors, and it locks the campaign. **Back to Draft** unlocks it.
6. Drafts save automatically, and with **Save draft**. They are restored after a reload. The **‹ Campaigns** list opens, edits or deletes saved campaigns.

Nothing is sent from the app.

## Using it (Phase 4: Mergo)

Open a **Ready** campaign and go to the **Mergo** tab. A Draft shows only "Mark it Ready first".

1. **Confirm recipients**: shows how many rows go into the sheet, who is left out and why (opted out, duplicate Mail ID or phone, invalid Mail ID), and checks every row against the preview. Tick the confirmation box.
2. **Download the recipient spreadsheet**: an .xlsx with headers `Email, Name, Course, Passing Year, College`. The campaign becomes **Exported** and stays locked. Downloading again needs a second confirmation, because the same people would get the email twice. Every download is listed.
3. **Open it in Google Sheets**: File → Import → Upload, then Replace spreadsheet.
4. **Create the Gmail draft**: **Copy subject** and **Copy formatted body**, then paste them into a new Gmail draft. Keep the `{{…}}` variables as they are.
5. **Run Mergo**: the steps use the exact labels from Mergo's help center.
6. **Import Mergo's results**: download the sheet from Google Sheets as .xlsx and upload it. Results are matched by Mail ID. Merge status and Merge date are shown exactly as Mergo wrote them. Rows missing from the file, rows that are not in the export and duplicate rows are flagged. The campaign never becomes "Sent".

**Send a test**: type up to 3 authorised addresses to download a separate test sheet. Each address gets one real recipient's version of the email. No Candidate address is included. Test addresses are saved only in this browser.

**Opt-out list**: addresses on it are left out of every export, for every campaign.

## Using it (Phase 5: Campaign management)

1. **Overview**: total, Draft and Exported campaigns, and recipients Mergo reported as `SENT`. Ready campaigns are part of the total.
   - Each recipient counts once per campaign, even if the spreadsheet was downloaded twice.
   - Only the exact value `SENT` counts, and only from imported results of recipient spreadsheets. It is not inbox delivery. The app has no delivery, open or click figures and shows none.
2. **Campaign history**: search by name, subject, course or year; filter by campaign status, result import status, and production or test; sort with the menu or the column headers.
3. **View campaign**: original content, recipient snapshot, status breakdown, export history and imported results. Test sheets and their results have their own section.
4. **Test campaigns** are left out of the overview. A campaign that has only produced test sheets counts as a test until its recipient spreadsheet is downloaded. **Mark as test** and **Count as production** override this.

`src/domain/mis-rules.js` is an unchanged copy of `azisly-mis/frontend/src/rules.js`, and a test checks that the two files match. To pick up changes from the MIS, copy the file again. Never edit the copy.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): layers, folder structure, data model, future Supabase integration
- [docs/MERGO.md](docs/MERGO.md): verified Mergo facts, manual steps, safety rules
- [docs/PLAN.md](docs/PLAN.md): phase plan, status, open questions
- [docs/LIVE-TEST.md](docs/LIVE-TEST.md): Phase 4 live Mergo test record
