# Integration roadmap

From this prototype to a feature of the official Azisly MIS. Each step needs its own approval. The table designs are in [ARCHITECTURE.md](ARCHITECTURE.md#future-supabase-integration).

## Before real use (required, whichever way it is built)

1. **Sending domain.** Send from an Azisly domain account with SPF, DKIM and DMARC. Start with small batches and check inbox placement: 1 of 3 live-test emails went to Spam.
2. **Consent.** Confirm that Candidates agreed to be contacted by email, and agree the opt-out wording and who processes the replies.
3. **Mergo plan.** Confirm the plan and its limits. The free plan reportedly allows 30 emails per campaign.
4. **Template wording.** Have the three templates approved. "Programme invitation" says places are limited and reserved, which must be true when it is sent.

## Steps

| Step | Work | Done when |
|---|---|---|
| **1. Database** | Add `campaigns`, `campaign_recipients`, `campaign_exports` and `email_suppressions` to Supabase, all admin-only through row-level security. | Non-admins can read nothing; a person can't be in one campaign twice. |
| **2. Services** | Write Supabase versions of the three stores (Candidates, campaigns, opt-outs). They have the same functions as today, so the pages barely change. | The existing unit tests pass against both versions. |
| **3. MIS pages** | Add Audience, Campaign builder and Campaign management to the MIS menu, using its login and session rules. Share one copy of the cleaning rules. | An admin can do the whole demo inside the MIS on a staging copy. |
| **4. Safety at scale** | Filter on the server, record who exported what and when, apply opt-outs in the database, keep spreadsheets in a private bucket, and set how long they are kept. | Two admins working at once can't export the same campaign twice unnoticed. |
| **5. Pilot** | One real campaign to a small group that agreed. Compare Mergo's results with real inboxes. | Results reviewed and approved before wider use. |

## Later, only if needed

Mergo has no public API. If campaigns become frequent, a dedicated email service would allow sending from the MIS, automatic unsubscribes, and real delivery and bounce data. That is a separate decision with its own cost and privacy review.
