# Folio Library Desk

Run from this folder with Node.js 22.13 or later:

```powershell
node scripts/local-desk.mjs
```

Open http://127.0.0.1:4173. The local server binds to loopback and stores book, member, and circulation records in `.sites-runtime/folio.sqlite`. The first launch includes eight sample titles and six fictional members. Set PORT or FOLIO_DB to override the local port or database file.

## Circulation

Use Catalog and Members to register books and borrowers. Issue book checks availability and prevents overlapping loans of the same title to one member. Return book shows the final fine. Loans last 14 calendar days and fines accrue at ₹5 per overdue day, using India Standard Time.

## Email reminders

Set RESEND_API_KEY and LIBRARY_FROM in the server environment, using a sender verified with Resend. Restart the local server with those values set and keep it running. Every 15 minutes it checks open loans due within two days. Accepted messages are recorded per loan. Sample addresses use example.invalid and are skipped. The Reminders tab shows delivery status.

Hosted deployments use D1 and the Worker scheduled handler. Configure an hourly scheduled invocation for unattended delivery. API requests also check pending reminders. Local and hosted records are separate.
