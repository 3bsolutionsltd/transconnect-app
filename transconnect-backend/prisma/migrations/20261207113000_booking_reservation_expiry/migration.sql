ALTER TYPE "BookingStatus" ADD VALUE 'EXPIRED';

CREATE TYPE "BookingReservationStatus" AS ENUM ('ACTIVE', 'EXPIRED');

ALTER TABLE "booking_orders"
ADD COLUMN "reservation_status" "BookingReservationStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN "hold_expires_at" TIMESTAMP(3),
ADD COLUMN "expired_at" TIMESTAMP(3);

ALTER TABLE "bookings"
ADD COLUMN "hold_expires_at" TIMESTAMP(3);

CREATE INDEX "booking_orders_reservation_status_hold_expires_at_idx"
ON "booking_orders"("reservation_status", "hold_expires_at");

INSERT INTO "booking_hold_policies" ("id", "online_hold_tiers", "updated_at")
VALUES (
  'global',
  '[{"departureWithinMinutes":120,"holdMinutes":5},{"departureWithinMinutes":1440,"holdMinutes":15},{"departureWithinMinutes":null,"holdMinutes":30}]'::jsonb,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;
