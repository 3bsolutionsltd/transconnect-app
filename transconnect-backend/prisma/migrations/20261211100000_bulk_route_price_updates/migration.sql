CREATE TABLE "route_price_change_audits" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "route_id" TEXT NOT NULL,
    "service_class_id" TEXT,
    "actor_user_id" TEXT NOT NULL,
    "adjustment_type" TEXT NOT NULL,
    "adjustment_value" DOUBLE PRECISION NOT NULL,
    "before_fare" DOUBLE PRECISION NOT NULL,
    "after_fare" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "route_price_change_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "route_price_change_audits_batch_id_idx" ON "route_price_change_audits"("batch_id");
CREATE INDEX "route_price_change_audits_route_id_created_at_idx" ON "route_price_change_audits"("route_id", "created_at");

ALTER TABLE "route_price_change_audits"
ADD CONSTRAINT "route_price_change_audits_route_id_fkey"
FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "route_price_change_audits"
ADD CONSTRAINT "route_price_change_audits_service_class_id_fkey"
FOREIGN KEY ("service_class_id") REFERENCES "route_service_classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "route_price_change_audits"
ADD CONSTRAINT "route_price_change_audits_actor_user_id_fkey"
FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
