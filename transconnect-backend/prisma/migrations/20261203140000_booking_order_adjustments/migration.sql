CREATE TYPE "BookingAdjustmentType" AS ENUM ('FIXED', 'PERCENTAGE');

ALTER TABLE "booking_orders"
ADD COLUMN "discount_type" "BookingAdjustmentType",
ADD COLUMN "discount_value" DOUBLE PRECISION,
ADD COLUMN "discount_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "discount_reason" TEXT,
ADD COLUMN "discount_applied_by_id" TEXT,
ADD COLUMN "discount_applied_at" TIMESTAMP(3);

CREATE TABLE "booking_other_charge_configs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount_type" "BookingAdjustmentType" NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_other_charge_configs_pkey" PRIMARY KEY ("id")
);
