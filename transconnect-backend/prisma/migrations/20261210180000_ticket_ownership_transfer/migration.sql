CREATE TYPE "TicketOwnershipTransferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');

ALTER TABLE "users"
ADD COLUMN "phone_verified_at" TIMESTAMP(3);

ALTER TABLE "bookings"
ADD COLUMN "ticket_token" TEXT;

CREATE TABLE "ticket_ownership_transfers" (
    "id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "sender_user_id" TEXT NOT NULL,
    "recipient_user_id" TEXT,
    "recipient_first_name" TEXT NOT NULL,
    "recipient_last_name" TEXT NOT NULL,
    "recipient_phone" TEXT NOT NULL,
    "status" "TicketOwnershipTransferStatus" NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ticket_ownership_transfers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ticket_ownership_transfers_booking_id_status_idx"
ON "ticket_ownership_transfers"("booking_id", "status");

CREATE INDEX "ticket_ownership_transfers_sender_user_id_status_idx"
ON "ticket_ownership_transfers"("sender_user_id", "status");

CREATE INDEX "ticket_ownership_transfers_recipient_phone_status_idx"
ON "ticket_ownership_transfers"("recipient_phone", "status");

CREATE INDEX "ticket_ownership_transfers_recipient_user_id_status_idx"
ON "ticket_ownership_transfers"("recipient_user_id", "status");

CREATE UNIQUE INDEX "ticket_ownership_transfers_one_pending_per_booking_idx"
ON "ticket_ownership_transfers"("booking_id")
WHERE "status" = 'PENDING';

ALTER TABLE "ticket_ownership_transfers"
ADD CONSTRAINT "ticket_ownership_transfers_booking_id_fkey"
FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ticket_ownership_transfers"
ADD CONSTRAINT "ticket_ownership_transfers_sender_user_id_fkey"
FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ticket_ownership_transfers"
ADD CONSTRAINT "ticket_ownership_transfers_recipient_user_id_fkey"
FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
