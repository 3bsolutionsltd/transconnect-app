export interface RouteServiceClassOption {
  id: string | null;
  name: string;
  fullRouteFare: number;
  seatNumbers: string[];
}

interface ApiRouteServiceClass {
  id?: string | null;
  name: string;
  fullRouteFare: number;
  seatNumbers?: string[];
  seats?: Array<{ seatNumber: string }>;
}

export function resolveServiceClasses(
  classes: ApiRouteServiceClass[] | undefined,
  route: { price: number; serviceClass?: string; bus?: { capacity?: number } }
): RouteServiceClassOption[] {
  if (classes?.length) {
    return classes.map((serviceClass) => ({
      id: serviceClass.id ?? null,
      name: serviceClass.name,
      fullRouteFare: Number(serviceClass.fullRouteFare),
      seatNumbers: serviceClass.seatNumbers
        ?? serviceClass.seats?.map((seat) => seat.seatNumber)
        ?? [],
    }));
  }

  const capacity = Math.max(0, Math.floor(Number(route.bus?.capacity) || 0));
  return [{
    id: null,
    name: route.serviceClass || 'Standard',
    fullRouteFare: Number(route.price),
    seatNumbers: Array.from({ length: capacity }, (_, index) => String(index + 1)),
  }];
}

export function calculateServiceClassFare(
  segmentFare: number,
  baseRouteFare: number,
  classFullRouteFare: number
): number {
  if (baseRouteFare <= 0 || classFullRouteFare === baseRouteFare) {
    return segmentFare;
  }

  return Math.round((segmentFare * classFullRouteFare) / baseRouteFare);
}
