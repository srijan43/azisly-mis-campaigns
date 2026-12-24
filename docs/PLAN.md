# Implementation plan

Work one phase at a time. Each phase ends with tests, a git commit and a stop for review. Nothing is deployed, pushed or integrated without approval.

| Phase | Deliverables | Tests | Status |
|---|---|---|---|
| 1. Planning and foundation | Separate repo; Vite shell (navy sidebar, 3 pages); Candidate model matching the MIS schema; 50 fictional Candidates; fixture source; Mergo research; these docs | Unit: fixture count, fields, MIS constraints, reserved domain, uniqueness. Production build. | Done |
| 2. Audience management | SheetJS; import cleaned MIS Excel (the MIS "Download filtered list" format); MIS cleaning rules reused; Course and Passing Year multi-select (OR within, AND across); search; 50 per page; select row, page or **all filtered**; de-duplication by Mail ID | Unit: filter logic, search, paging, select-all across pages, dedupe, import mapping. | Waiting |
| 3. Campaign builder | Name, subject, body editor; insert `{{Name}}`, `{{Course}}`, `{{Passing Year}}`, `{{College}}`; per-recipient preview; save drafts; recipient review and confirm (Draft to Ready); refuse unknown or unresolved tags; empty-value warnings | Unit: render, unknown and broken tags, empty values, status rules, draft save and load. | Waiting |
| 4. Mergo integration | `mergo/adapter.js`: .xlsx with headers that match the tags; split by row limit; copy subject and body; test export (at most 3 typed addresses); suppression list; export lock and confirm; written manual steps; **one real test to at most 3 addresses you authorise** | Unit: sheet headers and rows, no reserved columns, splitting, suppression, test limit, lock. Manual: the real Mergo test, recorded. | Waiting |
| 5. Campaign management | History list; details; recipient count; Draft, Ready, Exported; import Mergo's downloaded sheet and show "Merge status" exactly as written | Unit: results parse, matching by email, unknown rows reported. | Waiting |
| 6. Design and validation | Final styling (#EEF2F6 page, #F9FAFB cards, #F1F4F7 rows), responsive layouts; Playwright e2e for import, filter, personalise, dedupe, export; build check; founder demo script; Supabase notes | e2e plus all unit tests, production build | Waiting |

## Open questions

1. **Reusing the MIS cleaning rules (Phase 2):** copy `azisly-mis/frontend/src/rules.js` unchanged into this repo as `src/domain/mis-rules.js`, with a note saying where it came from? The MIS itself is not changed.
2. **Test addresses (Phase 4):** up to 3 addresses that you authorise in writing.
3. **Mergo account:** which Google account and Mergo plan will send the test? The free plan is said to allow 30 emails per campaign.
4. **Remote repository:** git is local only for now. Say where to push, if anywhere.
