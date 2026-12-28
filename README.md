# Folio Library Desk

## VS Code development

From the `folio` folder with dependencies installed, run `npm run dev` and open http://127.0.0.1:5173. Before starting Vite, npm applies pending SQL migrations from `drizzle/` to the local D1 emulator under `.wrangler/state/v3/d1/`. Wrangler tracks applied migrations. The first API read seeds an empty catalog. This database is separate from hosted D1 and the standalone preview.

## Standalone SQLite preview

Run from this folder with Node.js 22.13 or later:

```powershell
node scripts/local-desk.mjs
```

Open http://127.0.0.1:4173. The local server binds to loopback and stores book, member, and circulation records in `.sites-runtime/folio.sqlite`. The first launch includes eight sample titles and six fictional members. Set PORT or FOLIO_DB to override the local port or database file.

## Circulation

Use Catalog and Members to register books and borrowers. Issue book checks availability and prevents overlapping loans of the same title to one member. Return book shows the final fine. Loans last 14 calendar days and fines accrue at ₹5 per overdue day, using India Standard Time.

## Simulated notifications

Reminders uses the existing D1 or SQLite database. Every email is simulated. A daily check queues active subscriptions whose final expiry is exactly two calendar days away in India Standard Time. The Worker declares a daily 09:00 IST trigger. Opening the dashboard also runs a missed daily check. The local server must be running for unattended checks.

Run Reminder Check repeats the eligibility scan safely. Test Reminder uses a separate test history entry per borrower and expiry scenario, including sample borrowers without subscriptions. Tests do not enroll borrowers or suppress automatic reminders. Sent and Failed refer to the local delivery simulation.
