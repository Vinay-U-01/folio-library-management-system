CREATE TABLE `activity_log` (
	`id` text PRIMARY KEY NOT NULL,
	`library` text NOT NULL,
	`recorded` text NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`detail` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `activity_by_library` ON `activity_log` (`library`,`recorded`);--> statement-breakpoint
CREATE TABLE `loan_renewals` (
	`id` text PRIMARY KEY NOT NULL,
	`loan` integer NOT NULL,
	`recorded` text NOT NULL,
	`previousDue` text NOT NULL,
	`newDue` text NOT NULL,
	FOREIGN KEY (`loan`) REFERENCES `loans`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "later_due" CHECK("loan_renewals"."newDue">"loan_renewals"."previousDue")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loan_extension` ON `loan_renewals` (`loan`,`previousDue`);--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` integer PRIMARY KEY NOT NULL,
	`library` text NOT NULL,
	`book` integer NOT NULL,
	`member` integer NOT NULL,
	`requested` text NOT NULL,
	`closed` text,
	`fulfilledLoan` integer,
	FOREIGN KEY (`book`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fulfilledLoan`) REFERENCES `loans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_member` ON `reservations` (`book`,`member`) WHERE "reservations"."closed" is null;--> statement-breakpoint
CREATE INDEX `reservation_queue` ON `reservations` (`library`,`book`,`closed`,`id`);