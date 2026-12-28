# Direct Email

A second way to send a campaign, next to Mergo. **Phase 1 only simulates:** a fake sender makes up every result, no email leaves the computer, and production sending cannot be turned on.

## Run it

Needs Node.js 22.13 or newer (it includes SQLite).

```bash
npm install
cp .env.example .env                        # optional: sets 3 fictional test recipients
npm run admin:add -- admin@example.com      # shows a password once; run again for a new one
npm run server                              # terminal 1
npm run dev                                 # terminal 2, http://localhost:5174
```

Open a **Ready** campaign, then the **Direct Email** tab: choose Direct Email, record consent, approve, test, start the simulation. Without the server only this tab is unavailable; Mergo works as before.

## How it is built

```
Page (src/)                       unchanged design; talks only to /api through src/services/direct.js
   │
server/app.js                     Express: sign-in, admin check, routes; listens on 127.0.0.1 only
server/service.js                 the rules: submit, consent, approve, send, withdraw
server/worker.js                  background sending, limits, crash recovery, later news
server/email/message.js           one personalised email, for any provider
server/senders/fake.js            the only sender in Phase 1
server/db/sqlite.js, schema.sql   all SQL
src/domain/direct.js              rules shared by page and server
```

- **Another database:** write a module with the same async functions as `server/db/sqlite.js`. Each one is a complete atomic step. The page does not change.
- **Another provider:** write a sender with `name`, `simulated`, `send`, `find` and `events` (described in `server/senders/fake.js`).
- **Another login:** replace `server/auth.js`. The rest only uses `{ id, email, isAdmin }`.

## Rules

| Rule | How it is kept |
|---|---|
| Mergo or Direct Email, never both | Choosing Direct Email locks Mergo. A downloaded recipient spreadsheet locks Direct Email. **Withdraw** gives the campaign back, but never after a real send. |
| Only admins | Every route except sign-in needs an admin session. One admin can approve and send. |
| Approval | Covers the exact content and people, by hash. Any change needs a new approval. |
| Consent | Needs a source, evidence, a date and a confirmation. Candidates without it are left out. A withdrawal is not undone by a later college record. |
| Opt-outs | The browser's list is copied to the server before every approval and send. The server never removes anybody by itself. |
| No duplicates | One run per campaign, one row per Mail ID, unique in the database. People who got the same content in another campaign are left out. |
| Checked for every email | Consent, opt-out, duplicates and the production gate are checked again just before each send. |
| Test recipients | At most 3, set only in the server's `.env`. Test runs need no Candidate consent, because no Candidate gets them. |
| Daily limit | `DIRECT_DAILY_CAP`, 500 by default, over the last 24 hours. The rest waits. |

## Statuses

| Status | Meaning |
|---|---|
| Pending | Waiting, or busy at the provider and tried again (3 tries at most) |
| Sending | Being handed to the provider |
| Accepted | The provider took it. **Not proof that it reached the inbox.** |
| Failed | Surely not sent; the reason is shown |
| Unknown | It may have been sent, for example after a crash or timeout. **Never sent again automatically.** "Check with provider" looks for it. |
| Bounced, Replied, Unsubscribed | Later news from the provider |

Simulated results are marked in the database, in the API and on every row. A simulated unsubscribe never affects real sending or Mergo.

## Limits of Phase 1

- Campaigns still live in the browser; the server holds a copy of the submitted ones. The lock between Mergo and Direct Email therefore protects one browser. Copying a spreadsheet elsewhere is outside its control.
- A campaign locked to Direct Email can only go back to Mergo while the server runs.
- There is no public unsubscribe page, so no unsubscribe headers are added yet.
- The database file is not encrypted. It is in `server/data/`, which Git ignores. Use fictional data only.
- `node:sqlite` is still marked experimental in Node 24 and prints a warning.
- Consent that was withdrawn cannot be granted again in the app.

## Phase 2: Gmail (not started, needs approval)

- **Scopes:** `gmail.send`, and `gmail.readonly` for bounces, replies and checking Unknown emails. The second can read the whole mailbox, so use a dedicated one.
- **OAuth:** the server does the whole exchange, with `state` and PKCE. The refresh token is stored encrypted (AES-256-GCM). The key and client secret stay in the server's environment, outside the database, the page and Git.
- **Production sending stays off.** Only the authorised test recipients can be reached: `sendingProblem()` in `server/service.js` already refuses the rest for a real sender.

Needed first:

1. A Google Cloud project owned by the Azisly Workspace organisation, with the Gmail API on and the OAuth app set to **Internal**.
2. A dedicated sender mailbox. SPF, DKIM and DMARC for its domain.
3. A Web application OAuth client. Put its secret in `.env` yourself; never in chat or Git.
4. Up to 3 real test addresses whose owners agreed, in `.env`.
5. Before any Candidate is emailed: written confirmation from each college or placement department that its Candidates agreed to receive email from Azisly.
