export function getSearchFareOverrides(
  searchRoute: { price: number; baseRouteFare?: number },
  fullRoute: { price: number }
): { price: number; baseRouteFare: number } {
  const searchPrice = Number(searchRoute.price);
  const searchBaseRouteFare = Number(searchRoute.baseRouteFare);
  const fullRouteFare = Number(fullRoute.price);

  return {
    price: Number.isFinite(searchPrice) ? searchPrice : fullRouteFare,
    baseRouteFare: Number.isFinite(searchBaseRouteFare) && searchBaseRouteFare > 0
      ? searchBaseRouteFare
      : fullRouteFare,
  };
}

export function calculateClassSegmentFare(
  segmentFare: number,
  baseRouteFare: number,
  classFullRouteFare: number
): number {
  if (baseRouteFare <= 0 || classFullRouteFare === baseRouteFare) {
    return segmentFare;
  }

  return Math.round((segmentFare * classFullRouteFare) / baseRouteFare);
}
