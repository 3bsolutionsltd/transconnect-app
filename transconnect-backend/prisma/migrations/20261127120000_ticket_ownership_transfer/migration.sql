DO $$
BEGIN
    CREATE TYPE "TicketOwnershipTransferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "phone_verified_at" TIMESTAMP(3);

ALTER TABLE "bookings"
ADD COLUMN IF NOT EXISTS "ticket_token" TEXT;

CREATE TABLE IF NOT EXISTS "ticket_ownership_transfers" (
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

CREATE INDEX IF NOT EXISTS "ticket_ownership_transfers_booking_id_status_idx"
ON "ticket_ownership_transfers"("booking_id", "status");

CREATE INDEX IF NOT EXISTS "ticket_ownership_transfers_sender_user_id_status_idx"
ON "ticket_ownership_transfers"("sender_user_id", "status");

CREATE INDEX IF NOT EXISTS "ticket_ownership_transfers_recipient_phone_status_idx"
ON "ticket_ownership_transfers"("recipient_phone", "status");

CREATE INDEX IF NOT EXISTS "ticket_ownership_transfers_recipient_user_id_status_idx"
ON "ticket_ownership_transfers"("recipient_user_id", "status");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ticket_ownership_transfers_booking_id_fkey'
    ) THEN
        ALTER TABLE "ticket_ownership_transfers"
        ADD CONSTRAINT "ticket_ownership_transfers_booking_id_fkey"
        FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ticket_ownership_transfers_sender_user_id_fkey'
    ) THEN
        ALTER TABLE "ticket_ownership_transfers"
        ADD CONSTRAINT "ticket_ownership_transfers_sender_user_id_fkey"
        FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ticket_ownership_transfers_recipient_user_id_fkey'
    ) THEN
        ALTER TABLE "ticket_ownership_transfers"
        ADD CONSTRAINT "ticket_ownership_transfers_recipient_user_id_fkey"
        FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
