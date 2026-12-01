CREATE TABLE `membership_plans` (
	`months` integer PRIMARY KEY NOT NULL,
	`fee` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "four_plans" CHECK("membership_plans"."months" in (1,3,6,12)),
	CONSTRAINT "nonnegative_fee" CHECK("membership_plans"."fee">=0)
);
--> statement-breakpoint
CREATE TABLE `membership_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`warning` integer DEFAULT 7 NOT NULL,
	`adminHash` text,
	CONSTRAINT "one_settings" CHECK("membership_settings"."id"=1),
	CONSTRAINT "warning_range" CHECK("membership_settings"."warning" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE `membership_terms` (
	`id` integer PRIMARY KEY NOT NULL,
	`subscription` text NOT NULL,
	`sequence` integer NOT NULL,
	`months` integer NOT NULL,
	`recorded` text NOT NULL,
	`start` text NOT NULL,
	`expiry` text NOT NULL,
	`previousExpiry` text,
	`fee` integer NOT NULL,
	`payment` text NOT NULL,
	FOREIGN KEY (`subscription`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`months`) REFERENCES `membership_plans`(`months`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "valid_term" CHECK("membership_terms"."expiry">"membership_terms"."start" and "membership_terms"."sequence">=1 and "membership_terms"."fee">=0),
	CONSTRAINT "payment_status" CHECK("membership_terms"."payment" in ('Paid','Pending'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_sequence` ON `membership_terms` (`subscription`,`sequence`);--> statement-breakpoint
CREATE INDEX `term_expiry` ON `membership_terms` (`expiry`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`member` integer NOT NULL,
	`code` text NOT NULL,
	`mobile` text NOT NULL,
	`address` text NOT NULL,
	`registered` text NOT NULL,
	`archived` text,
	FOREIGN KEY (`member`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_member_unique` ON `subscriptions` (`member`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_code_unique` ON `subscriptions` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_mobile_unique` ON `subscriptions` (`mobile`);