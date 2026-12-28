# Final audit (Phase 6, 26 December 2026)

No email was sent during this audit.

## Problems found and fixed

| # | Problem | Effect | Fix |
|---|---|---|---|
| 1 | An unreadable opt-out list was treated as empty (reproduced). | People who opted out would be exported. | Exports stop with a message until a new list is started. The unreadable data is kept. |
| 2 | The spreadsheet was downloaded before the export was saved. | With full storage, a file could exist with no record, so a second send would give no warning. | The export is saved first. If saving fails, no file is made. |
| 3 | Two quick clicks on Download could start two exports. | Two files, one record. | One export at a time. |
| 4 | A second browser tab with an old copy could overwrite an Exported campaign. | The export record and lock would be lost. | Tabs follow each other's changes at once. |
| 5 | Unreadable campaign or Candidate data was overwritten by the next save. | Permanent loss. | It is moved to a separate `.unreadable` key first. |
| 6 | Test spreadsheets ignored the opt-out list. | An opted-out address could get a test. | The address is refused. |
| 7 | Some full-storage errors were silent (creating a campaign, adding opt-outs). | The click seemed to do nothing. | Clear messages, and a storage meter on the Candidates page that warns at 80%. |
| 8 | No limit on upload size. | A wrong or hostile file could freeze the page. | 10 MB limit. |
| 9 | Test campaigns were recognised by guessing. | A real campaign could be left out of the numbers. | Explicit Production and Test types. |
| 10 | Layout: columns hidden on tablet and in the Recipients tab, clipped campaign names, missing headings and spacing, faint secondary buttons. | Harder to use. | Fixed at 1366, 1024, 820 and 390 px. |

## Fixed after the audit

- **Contrast:** main buttons use a darker coral. White text on them now meets the 4.5 to 1 guideline (WCAG AA), also on hover. Green ticks, the amber step number and small coral labels were corrected too. The browser tests check the text on every main screen at four sizes. Disabled controls are exempt.
- **Template wording:** "Programme invitation" no longer says places are limited or reserved. A test stops such wording from coming back. Campaigns saved earlier keep their own text, so choose the template again in any old draft.

## Security

- **XSS:** every place that writes HTML was reviewed. Values are escaped, and the email body is rebuilt from an allowlist of tags. Previews run in a frame with scripts off. A Content Security Policy now also blocks inline scripts and outside requests; tests confirm it.
- **Spreadsheet injection:** cells starting with `=`, `+`, `-` or `@` are made safe, every cell is text, and risky Mail IDs are left out.
- **Data exposure:** no real recipient address is in the files or git history, and there are no keys or passwords. The app contacts only Google Fonts, which sees the visitor's IP address but no Candidate data.
- **Dependencies:** `npm audit` reports 0 known vulnerabilities. The only runtime dependency is SheetJS 0.20.3, from its official site. `npm audit` may not cover packages installed that way, so check its release notes when updating.

## Capacity and performance

Measured in Chromium on the development computer.

| What | Result |
|---|---|
| Browser storage | 5,242,675 characters for the whole app |
| Size per Candidate / campaign recipient / exported recipient | about 254 / 174 / 310 characters |
| Practical limits | about 20,000 Candidates, or 15,000 exported recipients, in total |
| 5,000 Candidates: load / create a campaign for all | under 0.5 s / about 0.3 s |
| Bundle (compressed) | app 35 kB, styles 5 kB; the Excel part (157 kB) loads only when needed |

## Spam finding

In the live test on 24 December 2026, all 3 emails arrived, but **1 of 3 landed in Spam**. Mergo reported `SENT` for all three.

- **SENT is not proof of inbox delivery.** The app says so wherever it shows the number.
- **Three emails are too few to give a rate.** They show only that the risk is real.
- **The cause is not known.** Likely factors are a sender with no history with that person, bulk-style content, and no dedicated sending domain.
- **Before any real campaign:** use an Azisly domain account with SPF, DKIM and DMARC, start with small batches, include only people who agreed, and check test inboxes at several providers.

## Risks that remain

1. **Browser storage is not encrypted and has no login.** Anyone using the same browser profile can read it. Do not load real Candidates on a shared computer. The MIS integration solves this.
2. **The local `exports/` folder holds the real live-test addresses.** Git ignores it, but copying or zipping the project folder would include it. Share a clean copy instead; see [DEMO.md](DEMO.md#sharing-the-demo).
3. **Opt-outs are added by hand** and exist only in one browser.
4. **The app cannot stop someone sending the same spreadsheet twice in Mergo.** It warns, but Mergo is outside its control.
5. **If this is ever hosted**, the server should also send `frame-ancestors 'none'`, which a page cannot set for itself.
