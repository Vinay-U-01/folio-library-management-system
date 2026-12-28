CREATE TABLE `owner_attempts` (
	`bucket` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL,
	`count` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `library_settings` (
	`library` text PRIMARY KEY NOT NULL,
	`warning` integer DEFAULT 7 NOT NULL,
	`adminHash` text
);
--> statement-breakpoint
CREATE TABLE `owners` (
	`library` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`libraryName` text NOT NULL,
	`mobile` text NOT NULL,
	`address` text NOT NULL,
	`passwordHash` text NOT NULL,
	`recoveryHash` text NOT NULL,
	`identity` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owners_email_unique` ON `owners` (`email`);--> statement-breakpoint
CREATE TABLE `library_prices` (
	`library` text DEFAULT 'legacy' NOT NULL,
	`months` integer NOT NULL,
	`fee` integer NOT NULL,
	FOREIGN KEY (`months`) REFERENCES `membership_plans`(`months`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_per_library` ON `library_prices` (`library`,`months`);--> statement-breakpoint
CREATE TABLE `owner_sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`library` text NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`library`) REFERENCES `owners`(`library`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `session_expiry` ON `owner_sessions` (`expires`);--> statement-breakpoint
DROP INDEX `books_isbn_unique`;--> statement-breakpoint
ALTER TABLE `books` ADD `library` text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `isbn_per_library` ON `books` (`library`,`isbn`);--> statement-breakpoint
DROP INDEX `members_email_unique`;--> statement-breakpoint
ALTER TABLE `members` ADD `library` text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE `members` ADD `number` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `email_per_library` ON `members` (`library`,`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `number_per_library` ON `members` (`library`,`number`);--> statement-breakpoint
DROP INDEX `subscriptions_code_unique`;--> statement-breakpoint
DROP INDEX `subscriptions_mobile_unique`;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `library` text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `code_per_library` ON `subscriptions` (`library`,`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `mobile_per_library` ON `subscriptions` (`library`,`mobile`);