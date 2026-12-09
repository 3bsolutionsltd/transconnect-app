CREATE TABLE "abandoned_checkout_reminders" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abandoned_checkout_reminders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "abandoned_checkout_reminders_booking_id_key"
ON "abandoned_checkout_reminders"("booking_id");

CREATE INDEX "abandoned_checkout_reminders_sent_at_idx"
ON "abandoned_checkout_reminders"("sent_at");

CREATE INDEX "abandoned_checkout_reminders_claimed_at_idx"
ON "abandoned_checkout_reminders"("claimed_at");

ALTER TABLE "abandoned_checkout_reminders"
ADD CONSTRAINT "abandoned_checkout_reminders_booking_id_fkey"
FOREIGN KEY ("booking_id") REFERENCES "bookings"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
