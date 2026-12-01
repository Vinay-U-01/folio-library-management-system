import {sqliteTable, integer, text} from 'drizzle-orm/sqlite-core';
export const books=sqliteTable('books',{id:integer().primaryKey(),title:text().notNull(),author:text().notNull(),isbn:text().notNull().unique(),copies:integer().notNull()});
export const members=sqliteTable('members',{id:integer().primaryKey(),name:text().notNull(),email:text().notNull().unique(),joined:text().notNull()});
export const loans=sqliteTable('loans',{id:integer().primaryKey(),book:integer().notNull().references(()=>books.id),member:integer().notNull().references(()=>members.id),issued:text().notNull(),due:text().notNull(),returned:text(),sent:text()});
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
  code:text().notNull().unique(), mobile:text().notNull().unique(), address:text().notNull(),
  registered:text().notNull(), archived:text()
});

export const membershipTerms=sqliteTable('membership_terms',{
  id:integer().primaryKey(), subscription:text().notNull().references(()=>subscriptions.id),
  sequence:integer().notNull(), months:integer().notNull().references(()=>membershipPlans.months),
  recorded:text().notNull(), start:text().notNull(), expiry:text().notNull(),previousExpiry:text(),
  fee:integer().notNull(), payment:text().notNull()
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
