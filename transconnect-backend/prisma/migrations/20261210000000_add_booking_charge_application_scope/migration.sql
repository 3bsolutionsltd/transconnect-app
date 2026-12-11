DO $$
BEGIN
    CREATE TYPE "BookingChargeApplicationScope" AS ENUM ('PER_TICKET', 'PER_BOOKING_ORDER', 'PER_CHECKOUT');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "booking_other_charge_configs"
ADD COLUMN IF NOT EXISTS "application_scope" "BookingChargeApplicationScope" NOT NULL DEFAULT 'PER_BOOKING_ORDER';
