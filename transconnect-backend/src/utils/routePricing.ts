export function capSegmentFare(segmentFare: number, routeFare: number): number {
  return Math.min(segmentFare, routeFare);
}

const MAX_AVERAGE_ROAD_SPEED_KMH = 200;

export function hasPlausibleAverageRoadSpeed(distanceKm: number, durationMinutes: number): boolean {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return true;
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return false;

  return (distanceKm * 60) / durationMinutes <= MAX_AVERAGE_ROAD_SPEED_KMH;
}
