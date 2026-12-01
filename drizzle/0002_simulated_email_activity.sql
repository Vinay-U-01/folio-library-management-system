CREATE TABLE `email_activity` (
	`id` integer PRIMARY KEY NOT NULL,
	`member` integer NOT NULL,
	`cycle` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`expiry` text NOT NULL,
	`generated` text NOT NULL,
	`processing` text,
	`completed` text,
	`status` text DEFAULT 'Queued' NOT NULL,
	`reason` text,
	FOREIGN KEY (`member`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "delivery_state" CHECK("email_activity"."status" in ('Queued','Processing','Sent','Failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_activity_cycle_unique` ON `email_activity` (`cycle`);--> statement-breakpoint
CREATE INDEX `email_status` ON `email_activity` (`status`);--> statement-breakpoint
CREATE TABLE `email_checks` (
	`day` text PRIMARY KEY NOT NULL,
	`checked` text NOT NULL
);
