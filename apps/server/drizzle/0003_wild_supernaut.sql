CREATE TABLE `schedule_posting` (
	`schedule_id` text NOT NULL,
	`month` text NOT NULL,
	`due_date` text NOT NULL,
	`entry_id` text NOT NULL,
	`posted_at` text NOT NULL,
	PRIMARY KEY(`schedule_id`, `month`),
	FOREIGN KEY (`schedule_id`) REFERENCES `schedule`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action
);
