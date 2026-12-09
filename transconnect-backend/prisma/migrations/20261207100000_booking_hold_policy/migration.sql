CREATE TABLE "booking_hold_policies" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "online_hold_tiers" JSONB NOT NULL,
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_hold_policies_pkey" PRIMARY KEY ("id")
);
