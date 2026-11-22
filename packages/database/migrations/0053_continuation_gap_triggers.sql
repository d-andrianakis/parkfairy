-- An extension of a stay under way is a booking that carries on from its parent (5A.5): it starts where
-- the parent ends, on the same space. The owner's gap belongs once, after the last piece, so while a
-- live continuation exists the parent's own gap is waived (`gap_waived`, `blocked_until = ends_at`), or
-- the two would overlap on the space and the exclusion constraint would refuse the extension.
--
-- Triggers, not code in the service, because the continuation can stop being live by many paths (a hold
-- that ran out and is swept in SQL, a hold let go, a cancellation by the driver, the owner or support, a
-- refund) and each would have to remember to give the gap back. The statuses are those that take a space
-- (`BLOCKING_STATUSES`, held in step by a test of the migrations).
--
-- Waiving runs BEFORE the continuation's row is written, so the exclusion constraint sees the parent
-- already shortened. Giving the gap back runs AFTER, and if another booking has taken the time since
-- (it may start where the parent ended, now that the gap was waived) the gap stays waived: the owner
-- loses a buffer once, and the cancellation that caused this never fails for it.
CREATE FUNCTION bookings_waive_parent_gap() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE bookings
    SET gap_waived = true, blocked_until = ends_at, updated_at = now()
    WHERE id = NEW.continues_booking_id AND NOT gap_waived;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER bookings_waive_parent_gap
  BEFORE INSERT OR UPDATE OF status, continues_booking_id ON bookings
  FOR EACH ROW
  WHEN (NEW.continues_booking_id IS NOT NULL AND NEW.status IN ('held', 'confirmed'))
  EXECUTE FUNCTION bookings_waive_parent_gap();--> statement-breakpoint
CREATE FUNCTION bookings_restore_parent_gap() RETURNS trigger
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
            AND c.status IN ('held', 'confirmed')
        );
  EXCEPTION WHEN exclusion_violation THEN
    NULL;
  END;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER bookings_restore_parent_gap
  AFTER UPDATE OF status ON bookings
  FOR EACH ROW
  WHEN (OLD.continues_booking_id IS NOT NULL
    AND OLD.status IN ('held', 'confirmed') AND NEW.status NOT IN ('held', 'confirmed'))
  EXECUTE FUNCTION bookings_restore_parent_gap();
