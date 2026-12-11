CREATE TYPE "BookingChargeApplicationScope" AS ENUM ('PER_TICKET', 'PER_BOOKING_ORDER', 'PER_CHECKOUT');

ALTER TABLE "booking_other_charge_configs"
ADD COLUMN "application_scope" "BookingChargeApplicationScope" NOT NULL DEFAULT 'PER_BOOKING_ORDER';
