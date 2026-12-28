# Connect Gmail

Do these steps once, in this order. Menu names were checked in Google's documentation on 28 December 2026; Google changes them now and then.

**Never paste the client secret, the token key or a password into a chat, an email or Git.** They belong only in the `.env` file on this computer.

## 1. Choose the mailbox

Use a Google Workspace mailbox made only for campaigns, for example `campaigns@your-company.com`. The app reads the whole mailbox to find bounces, replies and unsubscribes, so don't use a personal one. Check with your Workspace admin that SPF, DKIM and DMARC are set up for the domain.

## 2. Create the Google Cloud project

1. Open [console.cloud.google.com](https://console.cloud.google.com) with an account of your Workspace.
2. In the project menu at the top, choose **New project**. Name it, for example, `azisly-campaigns`. Under **Organization**, choose your company, not "No organization". Without it, *Internal* is not available in step 3.
3. Open **APIs & Services → Library**, find **Gmail API** and click **Enable**.

## 3. Set up the sign-in screen

1. Open **Google Auth Platform** and click **Get started**. Fill in the app name and a support email.
2. For **Audience**, choose **Internal**. Only people of your Workspace can then connect, and Google needs no app review.
3. Finish. Under **Data Access → Add or remove scopes**, add these two:
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/gmail.readonly`

## 4. Create the client

1. Open **Google Auth Platform → Clients → Create client**.
2. Application type: **Web application**.
3. Under **Authorized redirect URIs** add exactly:

   ```
   http://localhost:5190/api/google/callback
   ```
4. Click **Create**, then **download the JSON file** right away. Google shows the secret only once.

## 5. Put the settings into .env

In the project folder:

```bash
npm run gmail:setup -- "C:\Users\you\Downloads\client_secret_XXXX.json"
```

This copies the id and secret into `.env` and makes the key that encrypts the Gmail sign-in. It shows neither. Then open `.env` in the editor and fill in:

```
GOOGLE_WORKSPACE_DOMAIN=your-company.com
DIRECT_TEST_RECIPIENTS=first@…,second@…,third@…
DIRECT_PRODUCTION_SENDING=off
```

Use up to 3 real addresses whose owners agreed; ideally one Gmail, one Outlook and one Workspace address. Delete the downloaded JSON file.

## 6. Connect and test

1. Run `npm run build`, then `npm run server`, and open http://localhost:5190.
2. Open a **Ready** campaign, then the **Direct Email** tab. Sign in and click **Connect Gmail**. Choose the campaign mailbox and allow both permissions.
3. Click **Use Direct Email**, then **Send test**. This sends real emails, only to your test addresses.
4. In every test inbox, check the text, the sender name and the Unsubscribe link. Look in Spam too.
5. From one inbox reply "Thanks". From another use the Unsubscribe link. Within about two minutes the statuses become **Replied** and **Unsubscribed**.
6. If everything is right, click **The test emails arrived**. Remove the test address from **Opt-outs** if you want to test with it again.

Production sending stays off. It needs a separate approval, then `DIRECT_PRODUCTION_SENDING=on` and a restart.

## If something fails

| Message | What to do |
|---|---|
| `redirect_uri_mismatch` | The address in step 4 must match exactly. A change can take from 5 minutes to a few hours. |
| Your Google Workspace admin blocks this app | In [admin.google.com](https://admin.google.com): **Security → Access and data control → API controls**. Allow internal apps, or add this client as trusted. |
| Use a mailbox of … | You signed in with another account. Connect again and choose the campaign mailbox. |
| Gmail refused: … has not been used in project … | The Gmail API is not enabled (step 2). |
| Google ended this sign-in | Usually after a password change. Connect again; waiting emails continue. |
| Gmail's sending limit is reached | Wait. Sending continues by itself at the time shown. |
