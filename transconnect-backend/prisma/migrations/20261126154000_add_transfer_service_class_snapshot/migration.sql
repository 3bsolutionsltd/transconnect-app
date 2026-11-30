ALTER TABLE "booking_transfers"
ADD COLUMN IF NOT EXISTS "to_service_class_id" TEXT,
ADD COLUMN IF NOT EXISTS "to_service_class_name" TEXT,
ADD COLUMN IF NOT EXISTS "to_service_class_fare" DOUBLE PRECISION;
