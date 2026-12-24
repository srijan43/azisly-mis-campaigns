# Architecture

A standalone prototype of a Bulk Email Campaign tool for Azisly MIS. It uses the same stack as the MIS (plain HTML/CSS/JS with Vite, SheetJS, Node tests and Playwright) and no framework. It is built to move into the MIS later with little change.

## Layers

```
index.html + src/main.js        shell: navigation, wiring
        │
src/views/*                     one module per page; DOM only, no business rules
        │
src/domain/*                    pure rules: no DOM, no network, fully unit-tested
        │
src/services/*                  data in and out, behind small interfaces
   ├─ candidates/   where Candidates come from (fixture, Excel import, later Supabase)
   ├─ campaigns/    where campaigns are stored (localStorage now, later Supabase)
   ├─ suppression/  opt-out list
   └─ mergo/        Mergo adapter: build the recipient sheet, read the results sheet
```

Rules:
- Views call domain functions and services. Domain code never imports from views or services.
- Every service has one interface and swappable backends. A Supabase backend only has to match the same functions.
- Names follow MIS terms: Candidate, Course, Passing Year, Mail ID, MIS.

## Folder structure (target after Phase 6)

```
azisly-mis-campaigns/
  index.html
  package.json  vite.config.js  .env.example  .gitignore
  README.md
  docs/
    ARCHITECTURE.md       this file
    MERGO.md              verified Mergo facts and manual steps
    PLAN.md               phase plan and status
    DEMO.md               founder demo script                     (Phase 6)
  src/
    main.js               shell and routing
    styles.css
    data/
      fictional-candidates.js   50 fictional Candidates            (Phase 1)
    domain/
      candidate.js        MIS schema fields and constraints        (Phase 1)
      mis-rules.js        unchanged copy of azisly-mis/frontend/src/rules.js (Phase 2)
      importer.js         sheet rows to Candidates: MIS cleaning, duplicates, summary (Phase 2)
      audience.js         filter (OR within, AND across), search, paging,
                          select-all-filtered, de-duplication      (Phase 2)
      personalise.js      variables, render, unresolved-tag check  (Phase 3)
      campaign.js         campaign model and status rules          (Phase 3, 5)
    services/
      candidates/index.js       fixture source                     (Phase 1)
      candidates/local.js       LocalStorage store, unique Mail ID and phone (Phase 2)
      handoff.js                Audience to Builder selection handoff (Phase 2)
      campaigns/local.js        drafts and history in localStorage (Phase 3)
      suppression/local.js      opt-out list                       (Phase 4)
      mergo/adapter.js          recipient sheet build, results parse (Phase 4)
      excel.js                  SheetJS read and write helpers     (Phase 2)
    views/
      ui.js  audience.js  builder.js  review.js  history.js
  tests/
    *.test.js             node --test unit tests
    e2e.mjs               Playwright browser tests                 (from Phase 2)
```

## Data model

**Candidate**: the same columns as `public.candidates` in the MIS: `id, name, phone, email, course, passing_year, linkedin, facebook, college, created_at`. The 14 courses match `public.course_rules`. Checked by `candidateProblems()` in `src/domain/candidate.js`.

**Campaign** (Phase 3):
```
{ id, name, subject, body,
  audience: { courses[], years[], q, selectedIds[] | allFiltered, excludedIds[] },
  recipients: [{ candidateId, email, name, course, passing_year, college }],  // frozen at Ready
  status: 'Draft' | 'Ready' | 'Exported',
  exports: [{ at, file, rows, kind: 'live' | 'test' }],
  results: { importedAt, file, rows: [{ email, mergeStatus, mergeDate }] } | null,
  createdAt, updatedAt }
```
Status changes: Draft, then Ready (after recipient review and confirmation), then Exported (after the sheet is downloaded). Delivery results are only the "Merge status" values imported from Mergo's sheet, shown exactly as written.

## Future Supabase integration

The MIS already has `candidates`, row-level security that only lets admins in, and Supabase Auth. To integrate:

1. **Candidates:** add `services/candidates/supabase.js` with `listAll(filters)`. It uses the same queries as the MIS Candidates page (`course in (…)`, `passing_year in (…)`, an `ilike` search, paging) and the `candidate_facets()` RPC. Selecting all filtered Candidates sends the filter to the server instead of downloading every id.
2. **Campaigns:** new tables, all with `is_admin()` RLS policies like the existing ones:
   - `campaigns (id, name, subject, body, audience jsonb, status, created_by, created_at, updated_at)`
   - `campaign_recipients (campaign_id, candidate_id → candidates.id, email, merge_status, merge_date, primary key (campaign_id, candidate_id))`. The primary key prevents duplicate recipients in the database too.
   - `campaign_exports (id, campaign_id, kind, rows, file_path, created_at)`
   - `email_suppressions (email primary key, reason, created_at)`
3. **Storage:** exported sheets go in a private, admin-only bucket, like `cleaned-files`.
4. **UI:** the pages become new sidebar entries in the MIS, using MIS login and session handling.
5. **No service_role key in the browser, ever.** All access uses the anon key and RLS.
