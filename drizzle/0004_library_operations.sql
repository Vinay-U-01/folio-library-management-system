CREATE TABLE `fine_payments` (
	`id` integer PRIMARY KEY NOT NULL,
	`loan` integer NOT NULL,
	`amount` integer NOT NULL,
	`kind` text NOT NULL,
	`note` text NOT NULL,
	`recorded` text NOT NULL,
	FOREIGN KEY (`loan`) REFERENCES `loans`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "positive_amount" CHECK("fine_payments"."amount">0),
	CONSTRAINT "fine_kind" CHECK("fine_payments"."kind" in ('Paid','Waived'))
);
--> statement-breakpoint
CREATE INDEX `fine_loan` ON `fine_payments` (`loan`);--> statement-breakpoint
ALTER TABLE `library_settings` ADD `loanDays` integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE `library_settings` ADD `dailyFine` integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE `library_settings` ADD `backupKey` text;--> statement-breakpoint
ALTER TABLE `loans` ADD `dailyFine` integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE `membership_terms` ADD `paidOn` text;