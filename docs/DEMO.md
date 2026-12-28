# Founder demonstration (5 minutes)

Everything shown is fictional, except the live-test result, which is real and has its addresses replaced. Nothing is sent.

## Before you start

1. Run `npm run demo`. It builds the app and opens http://localhost:5180.
2. Copy that address into a new **Incognito window**. It starts empty, so every run is the same.
3. Open **Campaign management** and click **Load the demo workspace**.
4. Have the `demo/` folder open. It holds the two files you will upload.

To run it again, close the Incognito window and start from step 2.

## Script

| Time | Do | Say |
|---|---|---|
| **0:00 Overview** | Stay on **Campaign management**. Cards show 3 total, 1 Draft, 1 Exported, 0 SENT. | "This plans bulk email for our Candidates. These campaigns were never sent, so it says 0. It only shows numbers we can prove." |
| **0:30 Upload and clean** | **Candidates** → drop in `Demo_candidates_upload.xlsx`. Result: 14 read, 6 imported, 6 need fixing, 2 duplicates. | "Same Excel format and same cleaning rules as the MIS. Bad rows and duplicates never get in, and each has a reason." |
| **1:15 Pick the Candidates** | Course **BTech**; Passing Out Year **2025** and **2026**. 5 match. **Select all 5 matching** → **Create Campaign**. | "Filters combine, and the selection covers every page." |
| **1:45 Write and preview** | Name it "BTech demo campaign". Choose **Programme introduction**. Step through the preview with **›**. | "Each person sees their own name, course, year and college. If the college is missing, it uses a safe phrase." |
| **2:30 Check and lock** | **Review** → **Mark as Ready** → confirm. | "It can't go out with a broken variable or a duplicate. Ready locks it." |
| **2:50 Export safely** | **Mergo** tab: 4 will be exported, 1 left out (Parth Bose, opted out). Tick the box → **Download spreadsheet**. Point to steps 3 to 5. | "Someone who opted out is removed automatically, in every campaign. We then send through Mergo from our own Gmail. The app itself never sends." |
| **3:40 The real test** | **‹ Campaigns** → **Mergo live test (24 Dec 2026)** → **Mergo** tab. Show that the recipient download is blocked. Upload `Mergo_live_test_result_redacted.xlsx`: 3 of 3 matched, `SENT`. | "We ran this for real on 24 December with 3 of our own inboxes. This is Mergo's result, with the addresses replaced. Test campaigns can't reach Candidates." |
| **4:20 What we learned** | **Campaign management** → **View campaign** on the live test. Read the blue note. | "All 3 arrived, but one went to Spam, even though Mergo said SENT. So before a real campaign we need a properly set up Azisly sending domain." |
| **4:45 Close** | Back to the list. Cards show 4 total, 2 Exported, still 0 SENT. | "Tests never inflate the numbers. Next step is bringing this into the MIS." |

## Sharing the demo

Do not zip or copy the project folder: the local `exports/` folder holds the real test addresses. Make a clean copy, which holds only the committed files:

```
git archive --format=zip --output=../azisly-campaigns-demo.zip HEAD
```

## Likely questions

- **Can it send by itself?** No. Mergo has no public API, so the admin clicks Send in Mergo.
- **Can we see opens and clicks?** Only inside Mergo. It offers no documented export, so the app does not show them.
- **Can we use it with real Candidates now?** Not yet. See "Before real use" in [ROADMAP.md](ROADMAP.md).

`tests/e2e-demo.mjs` runs this script on every test run, so the numbers above stay correct. `npm run demo:files` recreates the two files.
