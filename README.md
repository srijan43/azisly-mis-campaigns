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

`src/domain/mis-rules.js` is an unchanged copy of `azisly-mis/frontend/src/rules.js`, and a test checks that the two files match. To pick up changes from the MIS, copy the file again. Never edit the copy.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): layers, folder structure, data model, future Supabase integration
- [docs/MERGO.md](docs/MERGO.md): verified Mergo facts, manual steps, safety rules
- [docs/PLAN.md](docs/PLAN.md): phase plan, status, open questions
