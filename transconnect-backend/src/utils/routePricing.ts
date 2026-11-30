export function capSegmentFare(segmentFare: number, routeFare: number): number {
  return Math.min(segmentFare, routeFare);
}
