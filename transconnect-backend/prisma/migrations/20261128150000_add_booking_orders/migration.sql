CREATE TYPE "BookingOrderType" AS ENUM ('RETURN');
CREATE TYPE "BookingLegType" AS ENUM ('OUTBOUND', 'RETURN');

CREATE TABLE "booking_orders" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "BookingOrderType" NOT NULL DEFAULT 'RETURN',
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "total_amount" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_orders_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "bookings"
    ADD COLUMN "booking_order_id" TEXT,
    ADD COLUMN "leg_type" "BookingLegType",
    ADD COLUMN "passenger_first_name" TEXT,
    ADD COLUMN "passenger_last_name" TEXT;

ALTER TABLE "payments"
    ADD COLUMN "booking_order_id" TEXT;

CREATE INDEX "booking_orders_user_id_created_at_idx" ON "booking_orders"("user_id", "created_at");
CREATE INDEX "bookings_booking_order_id_idx" ON "bookings"("booking_order_id");
CREATE UNIQUE INDEX "payments_booking_order_id_key" ON "payments"("booking_order_id");

ALTER TABLE "booking_orders"
    ADD CONSTRAINT "booking_orders_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bookings"
    ADD CONSTRAINT "bookings_booking_order_id_fkey"
    FOREIGN KEY ("booking_order_id") REFERENCES "booking_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payments"
    ADD CONSTRAINT "payments_booking_order_id_fkey"
    FOREIGN KEY ("booking_order_id") REFERENCES "booking_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
