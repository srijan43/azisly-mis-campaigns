# Direct Email

Sends personalised campaign emails from the website, through one connected Google Workspace mailbox. Mergo stays available as the fallback. **Production sending is off:** real emails go only to the authorised test recipients until it is approved and turned on.

## Run it

Needs Node.js 22.13 or newer (it includes SQLite).

```bash
npm install
npm run gmail:setup                         # first time: follow GMAIL-SETUP.md
npm run admin:add -- you@your-company.com   # shows a password once; run again for a new one
npm run build && npm run server             # http://localhost:5190
```

For development, run `npm run server` and `npm run dev` side by side and open http://localhost:5174. Without the server only the Direct Email tab is unavailable; Mergo works as before.

## How it is built

```
Page (src/)                       talks only to /api through src/services/direct.js
   │
server/app.js                     Express: sign-in, admin check, routes; listens on 127.0.0.1 only
server/service.js                 the rules: submit, approve, test, send, withdraw
server/worker.js                  background sending, limits, crash recovery, later news
server/email/                     message.js builds one email, mime.js turns it into an internet message
server/senders/gmail.js           Gmail: send, find, bounces, replies, unsubscribes
server/senders/fake.js            made-up results, for automated tests only (DIRECT_PROVIDER=fake)
server/google/mailbox.js          OAuth and Gmail API calls; the only file that contacts another computer
server/db/                        all SQL; numbered files upgrade an existing database
src/domain/direct.js              rules shared by page and server
```

- **Another database:** write a module with the same async functions as `server/db/sqlite.js`. Each one is a complete atomic step. The page does not change.
- **Another provider:** write a sender with the functions listed in `server/senders/fake.js`.
- **Another login:** replace `server/auth.js`. The rest only uses `{ id, email, isAdmin }`.

## Rules

| Rule | How it is kept |
|---|---|
| Production sending | Needs `DIRECT_PRODUCTION_SENDING=on` **and** a real test that an admin confirmed for this mailbox. The setting is checked again before every email. |
| Test recipients | At most 3, set only in the server's `.env`. |
| Demo list | Filled from the Mail IDs of an uploaded .xlsx when an admin opens the Direct Email tab, plus `DIRECT_DEMO_RECIPIENTS`; at most 20 together. A larger file adds nobody. Kept in the database, because `.env` holds secrets and is read only at the start. While it has addresses, a campaign emails only the selected Candidates on it, even with production sending on. The others are left out as "Not on the demo list". It also needs a confirmed real test and an approval, and is checked again before every email. **Clear the uploaded addresses** on the tab ends the demo. Uploads don't fill it when production sending is on. |
| Mergo or Direct Email, never both | Choosing Direct Email locks Mergo; a downloaded recipient spreadsheet locks Direct Email. **Withdraw** gives the campaign back, but never after a real send. |
| Only admins | Every route except sign-in needs an admin session. One admin can approve and send. |
| Approval | The admin confirms that Azisly may email these Candidates. It covers the exact mailbox, content and people. Any change needs a new approval. It is recorded with the user and time. |
| Who is left out | Invalid, duplicate and example addresses, opt-outs, and addresses that bounced as wrong. |
| Sending the same email again | A new campaign may repeat an email. Who already got it is shown before the approval, and the approval covers exactly these people. If two campaigns with the same content run at the same time, nobody gets it twice without that notice. |
| Attachments | PDF, Word and Excel, at most 5 files and 10 MB together. The server checks that the content matches the file ending. The approval covers the files: changing one needs a new approval. The files are stored in the database until the campaign is withdrawn. |
| Opt-outs | Every email has an Unsubscribe link and header. Those requests and "unsubscribe" replies are found in the mailbox about once a minute and added to the opt-out list, for Mergo too. Checked again before every email. |
| No accidental duplicates | One real run per campaign and one row per Mail ID, unique in the database. A send without a clear answer is never repeated. |
| Limits | `DIRECT_DAILY_CAP` (200) in 24 hours and `DIRECT_PER_MINUTE` (20). When Gmail reports its own limit, sending pauses until the time Gmail gives. |

There are no consent forms or document uploads. Azisly is still responsible for having the right to email these Candidates: Google's [use policy](https://workspace.google.com/intl/en/terms/use_policy/) forbids unsolicited mass email and allows suspending the account.

## Statuses

| Status | Meaning |
|---|---|
| Pending | Waiting, or to be tried again |
| Sending | Being handed to Gmail |
| Accepted | Gmail took it and gave a message ID. **Not proof that it reached the inbox.** |
| Failed | Surely not sent; the reason is shown |
| Unknown | It may have been sent, for example after a lost connection. **Never sent again automatically.** The server looks for it in the Sent folder for a day. |
| Bounced | A delivery report said it failed |
| Replied | A person answered. Automatic replies don't count. |
| Unsubscribed | Used the link, or asked by reply |

Gmail does not report delivery to the inbox, spam placement or opens, so the app does not show them.

## Credentials

- The client secret and the token key are only in `.env`, which Git ignores and the development server refuses to serve.
- The Gmail sign-in (refresh token) is stored encrypted with AES-256-GCM. Access tokens are only in memory.
- The page gets the mailbox address and its state, never a secret. The text of replies is not stored.
- **Disconnect** deletes the sign-in here and ends it at Google.
- Anyone who can read both `.env` and `server/data/` on this computer can use the mailbox. Protect the Windows account.

## Limits

- The server must be running to send and to notice unsubscribes, bounces and replies.
- Campaigns still live in the browser; the server holds a copy of the submitted ones. The lock between Mergo and Direct Email protects one browser.
- Candidate data in the database is not encrypted.
- The Unsubscribe link opens an email. One-click unsubscribe needs a public web address; Google requires it for senders of more than 5,000 emails a day to Gmail.
- Finding an Unknown email relies on Gmail keeping our own header in the Sent copy, which Google does not document. If it does not, the email stays Unknown; it is still never sent twice.
- `node:sqlite` is still marked experimental in Node 24.
