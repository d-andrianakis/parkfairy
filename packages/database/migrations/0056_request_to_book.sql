ALTER TABLE "bookings" DROP CONSTRAINT "bookings_status_check";--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_payment_check";--> statement-breakpoint
ALTER TABLE "email_outbox" DROP CONSTRAINT "email_outbox_kind_check";--> statement-breakpoint
DROP INDEX "bookings_continues_idx";--> statement-breakpoint
DROP INDEX "bookings_lapsed_payments_idx";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "is_request" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "answered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "answered_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "decline_reason" text;--> statement-breakpoint
ALTER TABLE "parking_locations" ADD COLUMN "booking_mode" text DEFAULT 'instant' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_requests_open_idx" ON "bookings" USING btree ("location_id","hold_expires_at") WHERE "bookings"."status" = 'requested';--> statement-breakpoint
CREATE INDEX "bookings_request_expiry_idx" ON "bookings" USING btree ("hold_expires_at") WHERE "bookings"."status" = 'requested';--> statement-breakpoint
CREATE INDEX "bookings_answered_by_user_idx" ON "bookings" USING btree ("answered_by_user_id") WHERE "bookings"."answered_by_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_continues_idx" ON "bookings" USING btree ("continues_booking_id") WHERE "bookings"."continues_booking_id" is not null and "bookings"."status" in ('held', 'requested', 'confirmed');--> statement-breakpoint
CREATE INDEX "bookings_lapsed_payments_idx" ON "bookings" USING btree ("updated_at") WHERE "bookings"."payment_status" in ('pending', 'authorized') and "bookings"."status" in ('expired', 'released', 'declined');--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_request_check" CHECK (("bookings"."status" not in ('requested', 'declined') or "bookings"."is_request") and ("bookings"."status" = 'declined') = ("bookings"."decline_reason" is not null) and ("bookings"."decline_reason" is null or "bookings"."decline_reason" in ('space_unavailable', 'vehicle_wont_fit', 'other', 'no_answer', 'listing_unavailable')) and ("bookings"."status" <> 'requested' or "bookings"."vehicle_plate" is not null) and ("bookings"."continues_booking_id" is null or not "bookings"."is_request") and ("bookings"."answered_by_user_id" is null or "bookings"."answered_at" is not null));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_status_check" CHECK ("bookings"."status" in ('held', 'requested', 'confirmed', 'declined', 'cancelled', 'expired', 'released'));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_payment_check" CHECK (("bookings"."payment_intent_id" is null) = ("bookings"."payment_status" is null) and ("bookings"."payment_status" is null or "bookings"."payment_status" in ('pending', 'authorized', 'processing', 'succeeded', 'refunding', 'refunded', 'canceled')));--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_kind_check" CHECK ("email_outbox"."kind" in ('listing-submitted', 'listing-approved', 'listing-changes-requested', 'onboarding-reminder', 'booking-confirmed', 'booking-cancelled', 'booking-payment-refunded', 'booking-request-sent', 'booking-request-declined', 'booking-request-expired', 'booking-requested', 'booking-starting-soon', 'booking-ending-soon', 'booking-space-occupied', 'booking-received', 'booking-cancelled-by-driver', 'booking-space-occupied-reported', 'calendar-import-conflict', 'booking-cancelled-by-team', 'listing-invite', 'listing-handover-offered', 'listing-handover-accepted', 'two-factor-removed', 'listing-suspended', 'listing-reinstated', 'account-suspended', 'account-reinstated', 'booking-cancelled-by-staff', 'dispute-parkfairy-bears', 'dispute-owners-bear'));--> statement-breakpoint
ALTER TABLE "parking_locations" ADD CONSTRAINT "parking_locations_booking_mode_check" CHECK ("parking_locations"."booking_mode" in ('instant', 'request'));--> statement-breakpoint
-- A request waiting for its owners (5A.8) takes the space as a hold does, until its deadline
-- (`hold_expires_at`, which availability reads as for a hold: `LAPSING_STATUSES`). So the exclusion
-- constraint (0015), the listing probe (0017) and the gap triggers (0053) name it too: every list of
-- statuses that take a space is `BLOCKING_STATUSES`, held in step by the migrations' test. Rebuilt
-- under the table's lock: a scan of `bookings`, small today (see progress.md for a big table).
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_space_no_overlap";--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_space_no_overlap"
  EXCLUDE USING gist (
    "space_id" WITH =,
    tstzrange("starts_at", "blocked_until", '[)') WITH &&
  ) WHERE ("status" in ('held', 'requested', 'confirmed'));--> statement-breakpoint
DROP INDEX "bookings_taken_by_listing_idx";--> statement-breakpoint
CREATE INDEX "bookings_taken_by_listing_idx" ON "bookings" USING gist (
  "location_id",
  tstzrange("starts_at", "blocked_until", '[)')
) WHERE ("status" in ('held', 'requested', 'confirmed'));--> statement-breakpoint
-- The gap triggers, as 0053 wrote them, with the same list. An extension is never a request
-- (`bookings_request_check`), so this changes nothing they do today; it keeps them honest.
DROP TRIGGER "bookings_waive_parent_gap" ON "bookings";--> statement-breakpoint
CREATE TRIGGER bookings_waive_parent_gap
  BEFORE INSERT OR UPDATE OF status, continues_booking_id ON bookings
  FOR EACH ROW
  WHEN (NEW.continues_booking_id IS NOT NULL AND NEW.status IN ('held', 'requested', 'confirmed'))
  EXECUTE FUNCTION bookings_waive_parent_gap();--> statement-breakpoint
CREATE OR REPLACE FUNCTION bookings_restore_parent_gap() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  BEGIN
    UPDATE bookings
      SET gap_waived = false, blocked_until = ends_at + make_interval(mins => gap_minutes), updated_at = now()
      WHERE id = NEW.continues_booking_id AND gap_waived
        AND NOT EXISTS (
          SELECT 1 FROM bookings c
          WHERE c.continues_booking_id = NEW.continues_booking_id AND c.id <> NEW.id
            AND c.status IN ('held', 'requested', 'confirmed')
        );
  EXCEPTION WHEN exclusion_violation THEN
    NULL;
  END;
  RETURN NULL;
END;
$$;--> statement-breakpoint
DROP TRIGGER "bookings_restore_parent_gap" ON "bookings";--> statement-breakpoint
CREATE TRIGGER bookings_restore_parent_gap
  AFTER UPDATE OF status ON bookings
  FOR EACH ROW
  WHEN (OLD.continues_booking_id IS NOT NULL
    AND OLD.status IN ('held', 'requested', 'confirmed') AND NEW.status NOT IN ('held', 'requested', 'confirmed'))
  EXECUTE FUNCTION bookings_restore_parent_gap();
