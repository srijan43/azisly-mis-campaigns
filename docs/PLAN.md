# Implementation plan

Work one phase at a time. Each phase ends with tests, a git commit and a stop for review. Nothing is deployed, pushed or integrated without approval.

| Phase | Deliverables | Tests | Status |
|---|---|---|---|
| 1. Planning and foundation | Separate repo; Vite shell (navy sidebar, 3 pages); Candidate model matching the MIS schema; 50 fictional Candidates; fixture source; Mergo research; these docs | Unit: fixture count, fields, MIS constraints, reserved domain, uniqueness. Production build. | Done (342183a) |
| 2. Audience management | SheetJS; import cleaned MIS Excel (the MIS "Download filtered list" format); MIS cleaning rules reused; Course and Passing Year multi-select (OR within, AND across); search; 25 per page; select row, page or **all filtered**; de-duplication by Mail ID | Unit: filter logic, search, paging, select-all across pages, dedupe, import mapping. e2e (Playwright): import, cleaning, duplicates, combined filters, cross-page selection, persistence, handoff, mobile layout. | Done (a9a956b) |
| 3. Campaign builder | Name, subject, body editor; insert `{{Name}}`, `{{Course}}`, `{{Passing Year}}`, `{{College}}`; per-recipient preview; save drafts; recipient review and confirm (Draft to Ready); refuse unknown or unresolved tags; empty-value warnings | Unit: sanitiser (41 XSS vectors), render, unknown, broken and split tags, empty values and fallbacks, templates, checklist, status rules, snapshots, draft store. e2e: templates, editing, variables, preview navigation, fallbacks, pasted-HTML and Candidate-data XSS, remove and restore, draft reload, Ready lock, snapshot after clearing Candidates, layouts. | Done (640d90e) |
| 4. Mergo integration | Mergo tab: export only when Ready; .xlsx with headers `Email, Name, Course, Passing Year, College`; fallbacks written in; opt-outs and duplicates left out; check against the preview; formula-injection guard; guided handoff (download, Google Sheets, copy subject and formatted body, Mergo steps, confirmation); opt-out list; Exported lock; re-export only after confirmation; test spreadsheet (at most 3 typed addresses); import Mergo's result sheet (Merge status and Merge date kept verbatim; missing, unmatched and duplicate rows flagged). File splitting dropped in favour of a warning above 500 rows. | Unit: headers, fallback, exclusions, preview check, formula injection, text-only cells, test rows, result parsing and matching, export states, never Sent, opt-out store. e2e: the full Mergo tab, including downloaded-file checks, re-export confirmation, clipboard, result import, persistence and mobile layout. Manual: the live Mergo test to 3 authorised addresses ([LIVE-TEST.md](LIVE-TEST.md)). | Done; live test passed 24 Dec 2026 |
| 5. Campaign management | Overview cards (total, Draft, Exported, reported as SENT by Mergo); history table with search, status, result and test filters, and sorting; read-only details (content, recipient snapshot, export history, results, status breakdown, separate test section); test campaigns left out of the overview | Unit: metrics, test exclusion, repeat downloads, result status, search, filters, sorting. e2e (`tests/e2e-history.mjs`): cards, table, filters, details, test marking, tablet and mobile layouts. | Done (6ad22a4) |
| 6. Design and validation | Explicit Production and Test types with migration; design review; end-to-end, security and storage audit; demo workspace, files and script; README, roadmap and audit report | Unit: types, migration, storage safety, opt-outs, demo data. e2e (`tests/e2e-demo.mjs`): the founder demo, audit cases, every screen at 4 widths. | Built; waiting for final approval |

### Direct Email

Express and SQLite during development; PostgreSQL/Supabase can replace SQLite later. Details: [DIRECT-EMAIL.md](DIRECT-EMAIL.md).

| Phase | Deliverables | Emails | Status |
|---|---|---|---|
| D1. Foundation | Local server, admin sign-in, consent, approval, background worker, fake sender, statuses, duplicate prevention, Mergo lock | None | Done (f676890) |
| D2. Gmail and tracking | OAuth, encrypted token, Gmail sender, bounces, replies, unsubscribes; consent forms removed | Authorised test recipients only | Built; the real test needs the Google Cloud setup ([GMAIL-SETUP.md](GMAIL-SETUP.md)) |
| D3. Production | Turn on production sending after the real test; start with a small group | Real | Needs separate approval |
| D4. Database and validation | Move to Supabase/PostgreSQL and MIS login, security review | – | Needs approval |

## Open questions

1. ~~Reusing the MIS cleaning rules~~: approved and done in Phase 2. It is an unchanged copy, and a test checks it against the MIS file.
2. ~~Test addresses (Phase 4)~~: 3 addresses authorised in chat. They are kept only in the browser and in the gitignored `exports/` folder.
3. ~~Mergo account~~: the live test was sent from your Google account on the free plan (assumed). For real campaigns: an Azisly domain sender (SPF, DKIM, DMARC) and a plan that covers the audience size.
4. **Remote repository:** git is local only for now. Say where to push, if anywhere.
