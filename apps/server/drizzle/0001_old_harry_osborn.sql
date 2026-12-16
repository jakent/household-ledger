PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_history` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` text NOT NULL,
	`action` text NOT NULL,
	`actor_person_id` text,
	`channel` text NOT NULL,
	`at` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`reason` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "history_subject_kind" CHECK(subject_kind IN ('entry', 'schedule', 'note', 'category')),
	CONSTRAINT "history_action" CHECK(action IN ('create', 'edit', 'confirm', 'discard', 'delete', 'restore', 'archive', 'unarchive', 'link', 'unlink', 'flag', 'resolve', 'pause', 'resume', 'skip')),
	CONSTRAINT "history_channel" CHECK(channel IN ('ui', 'mcp', 'schedule', 'import'))
);
--> statement-breakpoint
INSERT INTO `__new_history`("id", "household_id", "subject_kind", "subject_id", "action", "actor_person_id", "channel", "at", "before_json", "after_json", "reason") SELECT "id", "household_id", "subject_kind", "subject_id", "action", "actor_person_id", "channel", "at", "before_json", "after_json", "reason" FROM `history`;--> statement-breakpoint
DROP TABLE `history`;--> statement-breakpoint
ALTER TABLE `__new_history` RENAME TO `history`;--> statement-breakpoint
PRAGMA foreign_keys=ON;