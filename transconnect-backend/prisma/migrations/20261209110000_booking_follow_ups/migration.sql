CREATE TYPE "BookingFollowUpStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

CREATE TABLE "booking_follow_ups" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "owner_user_id" TEXT,
    "status" "BookingFollowUpStatus" NOT NULL DEFAULT 'OPEN',
    "next_action" TEXT NOT NULL,
    "due_at" TIMESTAMP(3),
    "outcome" TEXT,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_follow_ups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "booking_follow_ups_booking_id_key" ON "booking_follow_ups"("booking_id");
CREATE INDEX "booking_follow_ups_status_due_at_idx" ON "booking_follow_ups"("status", "due_at");
CREATE INDEX "booking_follow_ups_owner_user_id_status_idx" ON "booking_follow_ups"("owner_user_id", "status");

ALTER TABLE "booking_follow_ups"
ADD CONSTRAINT "booking_follow_ups_booking_id_fkey"
FOREIGN KEY ("booking_id") REFERENCES "bookings"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "booking_follow_ups"
ADD CONSTRAINT "booking_follow_ups_owner_user_id_fkey"
FOREIGN KEY ("owner_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
