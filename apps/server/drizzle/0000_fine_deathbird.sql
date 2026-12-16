CREATE TABLE `agent_token` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text,
	`revoked_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_token_token_hash_unique` ON `agent_token` (`token_hash`);--> statement-breakpoint
CREATE TABLE `category` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `category_share` (
	`category_id` text NOT NULL,
	`party_id` text NOT NULL,
	`rule` text NOT NULL,
	`numerator` integer,
	`denominator` integer,
	`amount_cents` integer,
	PRIMARY KEY(`category_id`, `party_id`),
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "category_share_rule_shape" CHECK((rule = 'fraction' AND numerator IS NOT NULL AND denominator IS NOT NULL AND amount_cents IS NULL AND denominator > 0 AND numerator >= 0 AND numerator <= denominator) OR (rule = 'amount' AND amount_cents IS NOT NULL AND numerator IS NULL AND denominator IS NULL AND amount_cents >= 0))
);
--> statement-breakpoint
CREATE TABLE `entry` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`payer_party_id` text NOT NULL,
	`paid_by_person_id` text,
	`payee_party_id` text,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`category_id` text,
	`schedule_id` text,
	`due_date` text,
	`settlement_method` text,
	`source_agent` text,
	`source_chat` text,
	`ynab_transaction_id` text,
	`duplicate_reason` text,
	`source_import` text,
	`created_by_person_id` text,
	`created_channel` text NOT NULL,
	`confirmed_by_person_id` text,
	`confirmed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`paid_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payee_party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`schedule_id`) REFERENCES `schedule`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`confirmed_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entry_kind" CHECK(kind IN ('expense', 'settlement')),
	CONSTRAINT "entry_status" CHECK(status IN ('draft', 'confirmed')),
	CONSTRAINT "entry_amount_positive" CHECK("entry"."amount_cents" > 0),
	CONSTRAINT "entry_channel" CHECK(created_channel IN ('ui', 'mcp', 'schedule', 'import')),
	CONSTRAINT "entry_settlement_method" CHECK(settlement_method IS NULL OR settlement_method IN ('venmo', 'zelle', 'cash', 'other')),
	CONSTRAINT "entry_kind_shape" CHECK((kind = 'expense' AND payee_party_id IS NULL AND settlement_method IS NULL) OR (kind = 'settlement' AND payee_party_id IS NOT NULL AND payee_party_id <> payer_party_id AND category_id IS NULL AND schedule_id IS NULL AND due_date IS NULL)),
	CONSTRAINT "entry_due_date_needs_schedule" CHECK("entry"."due_date" IS NULL OR "entry"."schedule_id" IS NOT NULL),
	CONSTRAINT "entry_draft_unconfirmed" CHECK("entry"."status" = 'confirmed' OR ("entry"."confirmed_at" IS NULL AND "entry"."confirmed_by_person_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_live_ynab_id` ON `entry` (`household_id`,`ynab_transaction_id`) WHERE "entry"."deleted_at" IS NULL AND "entry"."duplicate_reason" IS NULL AND "entry"."ynab_transaction_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `entry_live_schedule_due` ON `entry` (`schedule_id`,`due_date`) WHERE "entry"."deleted_at" IS NULL AND "entry"."due_date" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `entry_household_date` ON `entry` (`household_id`,`date`);--> statement-breakpoint
CREATE TABLE `flag` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`raised_by_person_id` text NOT NULL,
	`raised_at` text NOT NULL,
	`note_id` text NOT NULL,
	`resolved_by_person_id` text,
	`resolved_at` text,
	`resolution_note_id` text,
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`raised_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`note_id`) REFERENCES `note`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resolved_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resolution_note_id`) REFERENCES `note`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `flag_one_open_per_entry` ON `flag` (`entry_id`) WHERE "flag"."resolved_at" IS NULL;--> statement-breakpoint
CREATE TABLE `history` (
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
	CONSTRAINT "history_action" CHECK(action IN ('create', 'edit', 'confirm', 'discard', 'delete', 'restore', 'link', 'unlink', 'flag', 'resolve', 'pause', 'resume', 'skip')),
	CONSTRAINT "history_channel" CHECK(channel IN ('ui', 'mcp', 'schedule', 'import'))
);
--> statement-breakpoint
CREATE TABLE `household` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`time_zone` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invite` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`household_id` text NOT NULL,
	`party_id` text NOT NULL,
	`person_id` text,
	`display_name` text NOT NULL,
	`kind` text NOT NULL,
	`created_by_person_id` text,
	`expires_at` text NOT NULL,
	`used_at` text,
	`cancelled_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invite_kind" CHECK(kind IN ('invite', 'recovery', 'operator_recovery'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invite_token_hash_unique` ON `invite` (`token_hash`);--> statement-breakpoint
CREATE TABLE `note` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`author_person_id` text NOT NULL,
	`channel` text NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL,
	`edited_at` text,
	`deleted_at` text,
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "note_channel" CHECK(channel IN ('ui', 'mcp', 'schedule', 'import'))
);
--> statement-breakpoint
CREATE TABLE `party` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `passkey` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports` text,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `person` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`party_id` text NOT NULL,
	`display_name` text NOT NULL,
	`text_size` integer DEFAULT 0 NOT NULL,
	`bold` integer DEFAULT false NOT NULL,
	`high_contrast` integer DEFAULT false NOT NULL,
	`deactivated_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "person_text_size_range" CHECK("person"."text_size" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE `schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`description` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`payer_party_id` text NOT NULL,
	`category_id` text NOT NULL,
	`day_of_month` integer NOT NULL,
	`first_due_date` text NOT NULL,
	`post_from` text NOT NULL,
	`end_kind` text NOT NULL,
	`end_count` integer,
	`end_date` text,
	`end_total_cents` integer,
	`paused_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payer_party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "schedule_day_of_month" CHECK("schedule"."day_of_month" BETWEEN 1 AND 28),
	CONSTRAINT "schedule_amount_positive" CHECK("schedule"."amount_cents" > 0),
	CONSTRAINT "schedule_end_kind" CHECK(end_kind IN ('none', 'count', 'date', 'total')),
	CONSTRAINT "schedule_end_fields" CHECK((end_kind = 'none' AND end_count IS NULL AND end_date IS NULL AND end_total_cents IS NULL) OR (end_kind = 'count' AND end_count IS NOT NULL AND end_count >= 1 AND end_date IS NULL AND end_total_cents IS NULL) OR (end_kind = 'date' AND end_date IS NOT NULL AND end_count IS NULL AND end_total_cents IS NULL) OR (end_kind = 'total' AND end_total_cents IS NOT NULL AND end_total_cents > 0 AND end_count IS NULL AND end_date IS NULL))
);
--> statement-breakpoint
CREATE TABLE `schedule_share` (
	`schedule_id` text NOT NULL,
	`party_id` text NOT NULL,
	`rule` text NOT NULL,
	`numerator` integer,
	`denominator` integer,
	`amount_cents` integer,
	PRIMARY KEY(`schedule_id`, `party_id`),
	FOREIGN KEY (`schedule_id`) REFERENCES `schedule`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "schedule_share_rule_shape" CHECK((rule = 'fraction' AND numerator IS NOT NULL AND denominator IS NOT NULL AND amount_cents IS NULL AND denominator > 0 AND numerator >= 0 AND numerator <= denominator) OR (rule = 'amount' AND amount_cents IS NOT NULL AND numerator IS NULL AND denominator IS NULL AND amount_cents >= 0))
);
--> statement-breakpoint
CREATE TABLE `schedule_skip` (
	`schedule_id` text NOT NULL,
	`due_date` text NOT NULL,
	PRIMARY KEY(`schedule_id`, `due_date`),
	FOREIGN KEY (`schedule_id`) REFERENCES `schedule`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `session` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`passkey_id` text,
	`label` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`passkey_id`) REFERENCES `passkey`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `share` (
	`entry_id` text NOT NULL,
	`party_id` text NOT NULL,
	`rule` text NOT NULL,
	`numerator` integer,
	`denominator` integer,
	`amount_cents` integer,
	`owed_cents` integer NOT NULL,
	PRIMARY KEY(`entry_id`, `party_id`),
	FOREIGN KEY (`entry_id`) REFERENCES `entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`party_id`) REFERENCES `party`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "share_rule_shape" CHECK((rule = 'fraction' AND numerator IS NOT NULL AND denominator IS NOT NULL AND amount_cents IS NULL AND denominator > 0 AND numerator >= 0 AND numerator <= denominator) OR (rule = 'amount' AND amount_cents IS NOT NULL AND numerator IS NULL AND denominator IS NULL AND amount_cents >= 0) OR (rule = 'remainder' AND numerator IS NULL AND denominator IS NULL AND amount_cents IS NULL)),
	CONSTRAINT "share_owed_nonnegative" CHECK("share"."owed_cents" >= 0)
);
