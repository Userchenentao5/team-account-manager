CREATE TABLE `renewal_confirmation` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_id` integer NOT NULL,
	`kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`space_id` integer NOT NULL,
	`target_name` text NOT NULL,
	`old_date` text NOT NULL,
	`new_date` text NOT NULL,
	`expected_amount_minor` integer NOT NULL,
	`received_amount_minor` integer,
	`currency_code` text NOT NULL,
	`minor_unit` integer NOT NULL,
	`amount_usd` integer,
	`actor` text NOT NULL,
	`source` text DEFAULT 'email-confirmation' NOT NULL,
	`confirmed_at` text NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `renewal_token`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `renewal_confirmation_token_id_unique` ON `renewal_confirmation` (`token_id`);--> statement-breakpoint
CREATE TABLE `renewal_token` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`recipient_email` text NOT NULL,
	`billing_revision` integer NOT NULL,
	`billing_snapshot` text NOT NULL,
	`old_date` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `renewal_token_token_hash_unique` ON `renewal_token` (`token_hash`);--> statement-breakpoint
ALTER TABLE `child_account` ADD `billing_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `space` ADD `billing_revision` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Billing revisions make changed-then-restored records invalidate old mail too.
-- Triggers cover every writer, including cascades and existing admin forms.
CREATE TRIGGER space_billing_changed AFTER UPDATE OF expiry_date, current_period_start_date, opening_date, period_unit, period_count, amount_minor, currency_code, payment_channel_id ON space
WHEN OLD.expiry_date IS NOT NEW.expiry_date OR OLD.current_period_start_date IS NOT NEW.current_period_start_date OR OLD.opening_date IS NOT NEW.opening_date OR OLD.period_unit IS NOT NEW.period_unit OR OLD.period_count IS NOT NEW.period_count OR OLD.amount_minor IS NOT NEW.amount_minor OR OLD.currency_code IS NOT NEW.currency_code OR OLD.payment_channel_id IS NOT NEW.payment_channel_id
BEGIN
  UPDATE space SET billing_revision = OLD.billing_revision + 1 WHERE id = NEW.id;
  UPDATE renewal_token SET state = 'invalidated' WHERE kind = 'space' AND target_id = NEW.id AND state = 'pending';
END;
--> statement-breakpoint
CREATE TRIGGER child_billing_changed AFTER UPDATE OF next_payment_date, monthly_payment_day, billing_period_unit, billing_period_count, monthly_amount_minor, monthly_currency_code, monthly_rate_source, joined_date, space_id ON child_account
WHEN OLD.next_payment_date IS NOT NEW.next_payment_date OR OLD.monthly_payment_day IS NOT NEW.monthly_payment_day OR OLD.billing_period_unit IS NOT NEW.billing_period_unit OR OLD.billing_period_count IS NOT NEW.billing_period_count OR OLD.monthly_amount_minor IS NOT NEW.monthly_amount_minor OR OLD.monthly_currency_code IS NOT NEW.monthly_currency_code OR (OLD.monthly_rate_source = 'self-use') IS NOT (NEW.monthly_rate_source = 'self-use') OR OLD.joined_date IS NOT NEW.joined_date OR OLD.space_id IS NOT NEW.space_id
BEGIN
  UPDATE child_account SET billing_revision = OLD.billing_revision + 1 WHERE id = NEW.id;
  UPDATE renewal_token SET state = 'invalidated' WHERE kind = 'child' AND target_id = NEW.id AND state = 'pending';
END;
--> statement-breakpoint
CREATE TRIGGER space_renewal_deleted AFTER DELETE ON space BEGIN
  UPDATE renewal_token SET state = 'invalidated' WHERE kind = 'space' AND target_id = OLD.id AND state = 'pending';
END;
--> statement-breakpoint
CREATE TRIGGER child_renewal_deleted AFTER DELETE ON child_account BEGIN
  UPDATE renewal_token SET state = 'invalidated' WHERE kind = 'child' AND target_id = OLD.id AND state = 'pending';
END;
