CREATE TABLE "route_service_classes" (
    "id" TEXT NOT NULL,
    "route_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "full_route_fare" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "route_service_classes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "route_service_class_seats" (
    "id" TEXT NOT NULL,
    "route_id" TEXT NOT NULL,
    "service_class_id" TEXT NOT NULL,
    "seat_number" TEXT NOT NULL,

    CONSTRAINT "route_service_class_seats_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "bookings"
ADD COLUMN "service_class_id" TEXT,
ADD COLUMN "service_class_name" TEXT,
ADD COLUMN "service_class_fare" DOUBLE PRECISION;

INSERT INTO "route_service_classes" (
    "id", "route_id", "name", "full_route_fare", "created_at", "updated_at"
)
SELECT
    r."id" || '_legacy_class',
    r."id",
    COALESCE(NULLIF(TRIM(r."service_class"), ''), 'Standard'),
    r."price",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "routes" r;

INSERT INTO "route_service_class_seats" (
    "id", "route_id", "service_class_id", "seat_number"
)
SELECT
    r."id" || '_legacy_seat_' || seats.seat_number::TEXT,
    r."id",
    r."id" || '_legacy_class',
    seats.seat_number::TEXT
FROM "routes" r
JOIN "buses" b ON b."id" = r."busId"
CROSS JOIN LATERAL generate_series(1, b."capacity") AS seats(seat_number);

UPDATE "bookings" b
SET
    "service_class_id" = c."id",
    "service_class_name" = c."name",
    "service_class_fare" = COALESCE(b."actualPrice", b."totalAmount", c."full_route_fare")
FROM "route_service_classes" c
WHERE c."route_id" = b."routeId";

CREATE UNIQUE INDEX "route_service_classes_route_id_name_key"
ON "route_service_classes"("route_id", "name");

CREATE INDEX "route_service_classes_route_id_idx"
ON "route_service_classes"("route_id");

CREATE UNIQUE INDEX "route_service_class_seats_route_id_seat_number_key"
ON "route_service_class_seats"("route_id", "seat_number");

CREATE INDEX "route_service_class_seats_service_class_id_idx"
ON "route_service_class_seats"("service_class_id");

ALTER TABLE "route_service_classes"
ADD CONSTRAINT "route_service_classes_route_id_fkey"
FOREIGN KEY ("route_id") REFERENCES "routes"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "route_service_class_seats"
ADD CONSTRAINT "route_service_class_seats_route_id_fkey"
FOREIGN KEY ("route_id") REFERENCES "routes"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "route_service_class_seats"
ADD CONSTRAINT "route_service_class_seats_service_class_id_fkey"
FOREIGN KEY ("service_class_id") REFERENCES "route_service_classes"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_service_class_id_fkey"
FOREIGN KEY ("service_class_id") REFERENCES "route_service_classes"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
