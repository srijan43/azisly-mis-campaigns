# Azisly MIS · Campaigns (prototype)

A bulk email campaign tool for Azisly MIS. An admin picks Candidates by Course and Passing Year, writes a personalised email, and hands it to **Mergo Mail Merge** (a Google Sheets and Gmail add-on).

- **Two ways to send.** For **Mergo** it prepares the spreadsheet and the text, and the admin runs Mergo. **Direct Email** sends through a connected Gmail mailbox; for now only to authorised test recipients: see [docs/DIRECT-EMAIL.md](docs/DIRECT-EMAIL.md).
- **It is separate from the official Azisly MIS**, which this project does not change.
- **All Candidate data is fictional** and uses `@example.com` addresses.

## Run

Needs Node.js 22.13 or newer.

```bash
npm install
npm run dev        # development, http://localhost:5174
npm run demo       # production build for the founder demo, http://localhost:5180
npm test           # unit tests
npm run test:e2e   # builds, then runs the browser tests (Playwright)
npm run build      # production build in dist/
npm run server     # Direct Email server (optional), http://localhost:5190
```

If Playwright says its browser is missing, run `npx playwright install chromium` once.

## What it does

| Page | Purpose |
|---|---|
| **Candidates** | Upload an MIS-format .xlsx. The official MIS rules clean every row; rows to fix and duplicates are listed, not imported. Filter, search and select across pages, then **Create Campaign**. |
| **Campaign builder** | Templates, rich text, `{{Name}}` `{{Course}}` `{{Passing Year}}` `{{College}}`, a signature list, attached PDF, Word and Excel files, and a live preview per recipient. A checklist must pass before **Ready**. The **Mergo** tab exports the spreadsheet, guides the send and imports Mergo's results. |
| **Campaign management** | Overview, searchable history, and full details of each campaign. |

## Rules worth knowing

- **Campaign type:** every campaign is **Production** or **Test**. Test campaigns are left out of all overview numbers and can only make test spreadsheets (at most 3 typed addresses).
- **Status:** Draft → Ready → Exported. There is no "Sent" status. Exported campaigns stay locked, and downloading again needs a confirmation.
- **SENT** is Mergo's own word, counted exactly as written, once per person per campaign. It does not mean the email reached the inbox. The app shows no delivery, open or click figures, because it has none.
- **Opt-outs** are left out of every spreadsheet. If the list cannot be read, exports stop.
- **Data stays in this browser** (LocalStorage, about 5 million characters: roughly 20,000 Candidates, or 15,000 exported recipients). It is not encrypted, so do not load real Candidates on a shared computer.

`src/domain/mis-rules.js` is an unchanged copy of `azisly-mis/frontend/src/rules.js`; a test compares the two. Never edit the copy.

## Documents

- [docs/DEMO.md](docs/DEMO.md): 5-minute founder demonstration
- [docs/ROADMAP.md](docs/ROADMAP.md): steps to bring this into the MIS
- [docs/AUDIT.md](docs/AUDIT.md): final audit, open risks and the spam finding
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): layers, data model, Supabase design
- [docs/DIRECT-EMAIL.md](docs/DIRECT-EMAIL.md): the Direct Email method and its rules
- [docs/GMAIL-SETUP.md](docs/GMAIL-SETUP.md): connect Gmail, step by step
- [docs/MERGO.md](docs/MERGO.md) and [docs/LIVE-TEST.md](docs/LIVE-TEST.md): verified Mergo facts and the live test
- [docs/PLAN.md](docs/PLAN.md): phases and status
