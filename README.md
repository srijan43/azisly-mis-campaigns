# Azisly MIS · Campaigns (prototype)

A standalone prototype of a Bulk Email Campaign tool for Azisly MIS. Admins pick Candidates by Course and Passing Year, write a personalised email, and hand it to **Mergo Mail Merge** (a Google Sheets and Gmail add-on) as a recipient spreadsheet.

- This is separate from the official Azisly MIS, which this project does not change.
- All Candidate data here is **fictional** and uses `@example.com` addresses, which deliver to no one.
- Mergo has no documented API, so this tool does not send email. It prepares the spreadsheet and text, and the admin runs Mergo. See [docs/MERGO.md](docs/MERGO.md).

## Run

Needs Node.js 20.19 or newer.

```bash
npm install
npm run dev      # http://localhost:5174
npm test         # unit tests
npm run build    # production build in dist/
```

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): layers, folder structure, data model, future Supabase integration
- [docs/MERGO.md](docs/MERGO.md): verified Mergo facts, manual steps, safety rules
- [docs/PLAN.md](docs/PLAN.md): phase plan, status, open questions
