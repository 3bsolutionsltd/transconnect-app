-- Repair deployments where the ticket-transfer migration was recorded as
-- applied but the nullable booking token column was not created.
ALTER TABLE "bookings"
ADD COLUMN IF NOT EXISTS "ticket_token" TEXT;
