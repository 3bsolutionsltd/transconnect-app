CREATE UNIQUE INDEX IF NOT EXISTS "ticket_ownership_transfers_one_pending_per_booking_idx"
ON "ticket_ownership_transfers"("booking_id")
WHERE "status" = 'PENDING';
