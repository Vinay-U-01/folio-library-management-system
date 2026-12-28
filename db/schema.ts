import {sqliteTable, integer, text} from 'drizzle-orm/sqlite-core';
const libraryColumn=()=>text('library').notNull().default('legacy');
export const owners=sqliteTable('owners',{
  library:text().primaryKey(),email:text().notNull().unique(),name:text().notNull(),
  libraryName:text().notNull(),mobile:text().notNull(),address:text().notNull(),
  passwordHash:text().notNull(),recoveryHash:text().notNull(),identity:text()
});
export const sessions=sqliteTable('owner_sessions',{
  digest:text().primaryKey(),library:text().notNull().references(()=>owners.library),
  expires:integer().notNull()
},t=>[index('session_expiry').on(t.expires)]);
export const attempts=sqliteTable('owner_attempts',{
  bucket:text().primaryKey(),expires:integer().notNull(),count:integer().notNull()
});
export const librarySettings=sqliteTable('library_settings',{
  library:text().primaryKey(),warning:integer().notNull().default(7),adminHash:text(),
  loanDays:integer().notNull().default(14),dailyFine:integer().notNull().default(500),backupKey:text()
});
export const prices=sqliteTable('library_prices',{
  library:libraryColumn(),months:integer().notNull().references(()=>membershipPlans.months),fee:integer().notNull()
},t=>[uniqueIndex('plan_per_library').on(t.library,t.months)]);
export const books=sqliteTable('books',{id:integer().primaryKey(),title:text().notNull(),author:text().notNull(),isbn:text().notNull(),copies:integer().notNull(),library:libraryColumn()},t=>[uniqueIndex('isbn_per_library').on(t.library,t.isbn)]);
export const members=sqliteTable('members',{id:integer().primaryKey(),name:text().notNull(),email:text().notNull(),joined:text().notNull(),library:libraryColumn(),number:integer()},t=>[uniqueIndex('email_per_library').on(t.library,t.email),uniqueIndex('number_per_library').on(t.library,t.number)]);
export const loans=sqliteTable('loans',{id:integer().primaryKey(),book:integer().notNull().references(()=>books.id),member:integer().notNull().references(()=>members.id),issued:text().notNull(),due:text().notNull(),returned:text(),sent:text(),dailyFine:integer().notNull().default(500)});
export const finePayments=sqliteTable('fine_payments',{
  id:integer().primaryKey(),loan:integer().notNull().references(()=>loans.id),
  amount:integer().notNull(),kind:text().notNull(),note:text().notNull(),recorded:text().notNull()
},t=>[index('fine_loan').on(t.loan),check('positive_amount',sql`${t.amount}>0`),
  check('fine_kind',sql`${t.kind} in ('Paid','Waived')`)]);
import {check, index, uniqueIndex} from 'drizzle-orm/sqlite-core';
import {sql} from 'drizzle-orm';

export const membershipPlans=sqliteTable('membership_plans',{
  months:integer().primaryKey(), fee:integer().notNull().default(0)
},t=>[check('four_plans',sql`${t.months} in (1,3,6,12)`),check('nonnegative_fee',sql`${t.fee}>=0`)]);

export const membershipSettings=sqliteTable('membership_settings',{
  id:integer().primaryKey(), warning:integer().notNull().default(7), adminHash:text()
},t=>[check('one_settings',sql`${t.id}=1`),check('warning_range',sql`${t.warning} between 0 and 365`)]);

export const subscriptions=sqliteTable('subscriptions',{
  id:text().primaryKey(), member:integer().notNull().unique().references(()=>members.id),
  code:text().notNull(), mobile:text().notNull(), address:text().notNull(),library:libraryColumn(),
  registered:text().notNull(), archived:text()
},t=>[uniqueIndex('code_per_library').on(t.library,t.code),uniqueIndex('mobile_per_library').on(t.library,t.mobile)]);

export const membershipTerms=sqliteTable('membership_terms',{
  id:integer().primaryKey(), subscription:text().notNull().references(()=>subscriptions.id),
  sequence:integer().notNull(), months:integer().notNull().references(()=>membershipPlans.months),
  recorded:text().notNull(), start:text().notNull(), expiry:text().notNull(),previousExpiry:text(),
  fee:integer().notNull(), payment:text().notNull(),paidOn:text()
},t=>[uniqueIndex('subscription_sequence').on(t.subscription,t.sequence),
  index('term_expiry').on(t.expiry),check('valid_term',sql`${t.expiry}>${t.start} and ${t.sequence}>=1 and ${t.fee}>=0`),
  check('payment_status',sql`${t.payment} in ('Paid','Pending')`)]);
export const emailActivity=sqliteTable('email_activity',{
  id:integer().primaryKey(), member:integer().notNull().references(()=>members.id),
  cycle:text().notNull().unique(), kind:text().notNull(), name:text().notNull(), email:text().notNull(),
  expiry:text().notNull(), generated:text().notNull(), processing:text(), completed:text(),
  status:text().notNull().default('Queued'), reason:text()
},t=>[index('email_status').on(t.status),check('delivery_state',sql`${t.status} in ('Queued','Processing','Sent','Failed')`)]);
export const emailChecks=sqliteTable('email_checks',{day:text().primaryKey(),checked:text().notNull()});
export const reservations=sqliteTable('reservations',{
  id:integer().primaryKey(),library:text().notNull(),book:integer().notNull().references(()=>books.id),
  member:integer().notNull().references(()=>members.id),requested:text().notNull(),
  closed:text(),fulfilledLoan:integer().references(()=>loans.id)
},t=>[uniqueIndex('waiting_member').on(t.book,t.member).where(sql`${t.closed} is null`),
  index('reservation_queue').on(t.library,t.book,t.closed,t.id)]);
export const loanRenewals=sqliteTable('loan_renewals',{
  id:text().primaryKey(),loan:integer().notNull().references(()=>loans.id),recorded:text().notNull(),
  previousDue:text().notNull(),newDue:text().notNull()
},t=>[uniqueIndex('loan_extension').on(t.loan,t.previousDue),check('later_due',sql`${t.newDue}>${t.previousDue}`)]);
export const activityLog=sqliteTable('activity_log',{
  id:text().primaryKey(),library:text().notNull(),recorded:text().notNull(),
  actor:text().notNull(),action:text().notNull(),detail:text().notNull()
},t=>[index('activity_by_library').on(t.library,t.recorded)]);
