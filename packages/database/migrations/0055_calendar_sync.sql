CREATE TABLE "parking_space_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"source" text NOT NULL,
	"import_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parking_space_blocks_range_check" CHECK ("parking_space_blocks"."starts_at" < "parking_space_blocks"."ends_at"),
	CONSTRAINT "parking_space_blocks_source_check" CHECK ("parking_space_blocks"."source" in ('owner', 'import')),
	CONSTRAINT "parking_space_blocks_kind_check" CHECK (case when "parking_space_blocks"."source" = 'import' then "parking_space_blocks"."import_id" is not null and "parking_space_blocks"."note" is null else "parking_space_blocks"."import_id" is null and extract(epoch from "parking_space_blocks"."starts_at")::bigint % 1800 = 0 and extract(epoch from "parking_space_blocks"."ends_at")::bigint % 1800 = 0 and ("parking_space_blocks"."note" is null or char_length("parking_space_blocks"."note") between 1 and 80) end)
);
--> statement-breakpoint
CREATE TABLE "space_calendar_feeds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"locale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_fetched_at" timestamp with time zone,
	CONSTRAINT "space_calendar_feeds_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "space_calendar_feeds_token_check" CHECK ("space_calendar_feeds"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "space_calendar_feeds_locale_check" CHECK ("space_calendar_feeds"."locale" in ('el', 'en'))
);
--> statement-breakpoint
CREATE TABLE "space_calendar_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"location_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"url_encrypted" text NOT NULL,
	"url_hash" text NOT NULL,
	"host" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempted_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"event_count" integer,
	"truncated" boolean DEFAULT false NOT NULL,
	"problem" text,
	"failures" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "space_calendar_imports_url_check" CHECK ("space_calendar_imports"."url_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "space_calendar_imports_problem_check" CHECK ("space_calendar_imports"."problem" is null or "space_calendar_imports"."problem" in ('unreachable', 'blockedAddress', 'httpError', 'timeout', 'tooLarge', 'notCalendar')),
	CONSTRAINT "space_calendar_imports_events_check" CHECK ("space_calendar_imports"."event_count" is null or "space_calendar_imports"."event_count" between 0 and 500)
);
--> statement-breakpoint
ALTER TABLE "email_outbox" DROP CONSTRAINT "email_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "parking_space_blocks" ADD CONSTRAINT "parking_space_blocks_location_id_parking_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."parking_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_space_blocks" ADD CONSTRAINT "parking_space_blocks_space_id_parking_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."parking_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_space_blocks" ADD CONSTRAINT "parking_space_blocks_import_id_space_calendar_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."space_calendar_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parking_space_blocks" ADD CONSTRAINT "parking_space_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_calendar_feeds" ADD CONSTRAINT "space_calendar_feeds_space_id_parking_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."parking_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_calendar_feeds" ADD CONSTRAINT "space_calendar_feeds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_calendar_imports" ADD CONSTRAINT "space_calendar_imports_location_id_parking_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."parking_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_calendar_imports" ADD CONSTRAINT "space_calendar_imports_space_id_parking_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."parking_spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_calendar_imports" ADD CONSTRAINT "space_calendar_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parking_space_blocks_space_ends_idx" ON "parking_space_blocks" USING btree ("space_id","ends_at");--> statement-breakpoint
CREATE INDEX "parking_space_blocks_import_idx" ON "parking_space_blocks" USING btree ("import_id") WHERE "parking_space_blocks"."import_id" is not null;--> statement-breakpoint
CREATE INDEX "parking_space_blocks_created_by_idx" ON "parking_space_blocks" USING btree ("created_by") WHERE "parking_space_blocks"."created_by" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "space_calendar_feeds_space_user_idx" ON "space_calendar_feeds" USING btree ("space_id","user_id");--> statement-breakpoint
CREATE INDEX "space_calendar_feeds_user_idx" ON "space_calendar_feeds" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "space_calendar_imports_space_url_idx" ON "space_calendar_imports" USING btree ("space_id","url_hash");--> statement-breakpoint
CREATE INDEX "space_calendar_imports_due_idx" ON "space_calendar_imports" USING btree ("next_sync_at");--> statement-breakpoint
CREATE INDEX "space_calendar_imports_location_idx" ON "space_calendar_imports" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "space_calendar_imports_created_by_idx" ON "space_calendar_imports" USING btree ("created_by") WHERE "space_calendar_imports"."created_by" is not null;--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_kind_check" CHECK ("email_outbox"."kind" in ('listing-submitted', 'listing-approved', 'listing-changes-requested', 'onboarding-reminder', 'booking-confirmed', 'booking-cancelled', 'booking-payment-refunded', 'booking-starting-soon', 'booking-ending-soon', 'booking-space-occupied', 'booking-received', 'booking-cancelled-by-driver', 'booking-space-occupied-reported', 'calendar-import-conflict', 'booking-cancelled-by-team', 'listing-invite', 'listing-handover-offered', 'listing-handover-accepted', 'two-factor-removed', 'listing-suspended', 'listing-reinstated', 'account-suspended', 'account-reinstated', 'booking-cancelled-by-staff', 'dispute-parkfairy-bears', 'dispute-owners-bear'));--> statement-breakpoint
-- Which spaces of a listing a stay meets (5A.7): availability asks this beside the bookings' own
-- probe (`bookings_taken_by_listing_idx`, 0017), in the same shape, so one GiST probe per listing.
CREATE INDEX "parking_space_blocks_taken_idx" ON "parking_space_blocks" USING gist (
  "location_id",
  tstzrange("starts_at", "ends_at", '[)')
);--> statement-breakpoint
-- An owner's own blocks on a space never overlap: two answers for the same time, and removing one
-- would leave the other the owner forgot. Imported blocks are the other calendar's, as it has them.
-- btree_gist (0000) provides = for the uuid column.
ALTER TABLE "parking_space_blocks" ADD CONSTRAINT "parking_space_blocks_owner_no_overlap"
  EXCLUDE USING gist (
    "space_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("source" = 'owner');
