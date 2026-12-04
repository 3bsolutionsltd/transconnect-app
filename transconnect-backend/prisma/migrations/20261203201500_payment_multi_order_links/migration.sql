CREATE TABLE "payment_booking_orders" (
    "payment_id" TEXT NOT NULL,
    "booking_order_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_booking_orders_pkey" PRIMARY KEY ("payment_id", "booking_order_id")
);

CREATE INDEX "payment_booking_orders_booking_order_id_idx"
    ON "payment_booking_orders"("booking_order_id");

ALTER TABLE "payment_booking_orders"
    ADD CONSTRAINT "payment_booking_orders_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_booking_orders"
    ADD CONSTRAINT "payment_booking_orders_booking_order_id_fkey"
    FOREIGN KEY ("booking_order_id") REFERENCES "booking_orders"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "payment_booking_orders" ("payment_id", "booking_order_id")
SELECT "id", "booking_order_id"
FROM "payments"
WHERE "booking_order_id" IS NOT NULL;

CREATE UNIQUE INDEX "payment_booking_orders_booking_order_id_key"
    ON "payment_booking_orders"("booking_order_id");
