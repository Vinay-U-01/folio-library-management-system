# Folio – Library Management System

Folio is a web-based Library Management System developed to make everyday library activities easier to manage. It provides features for managing books, members, book issues, returns, overdue fines and membership reminders.

## Features

- Manage books and library members.
- Issue and return books.
- Check book availability.
- Calculate overdue fines automatically.
- Track membership expiry dates.
- Run and test membership reminders.
- Store library records using D1 and SQLite databases.

## Screenshots

### Dashboard
![Dashboard](screenshots/dashboard.png)

### Book Catalog
![Book Catalog](screenshots/catalog.png)

### Member Management
![Members](screenshots/members.png)

### Book Circulation
![Circulation](screenshots/circulation.png)

### Reminders
![Reminders](screenshots/reminders.png)

## Technologies Used

- TypeScript
- React
- Vite
- Cloudflare Workers
- Cloudflare D1
- SQLite
- Drizzle ORM

## Project Setup

**Requirements:** Node.js 22.13 or later.

1. Clone the repository:

```bash
git clone https://github.com/Vinay-U-01/folio-library-management-system.git
```

2. Open the project folder:

```bash
cd folio-library-management-system
```

3. Install dependencies:

```bash
npm install
```

4. Start the development server:

```bash
npm run dev
```

5. Open http://127.0.0.1:5173 in your browser.

## Standalone SQLite Preview

Run the following command:

```bash
node scripts/local-desk.mjs
```

Open http://127.0.0.1:4173 in your browser.

## Circulation Rules

- Loan period: 14 days.
- Overdue fine: ₹5 per day.
- Date calculations use Indian Standard Time (IST).

## Notifications

The reminder system checks for memberships expiring in two days. A daily check is configured for 09:00 IST.

**Note:** Email notifications are simulated; actual emails are not sent.

---

**Project:** Folio – Library Management System  
**Developer:** Vinay