export interface RouteServiceClassOption {
  id: string | null;
  name: string;
  fullRouteFare: number;
  seatNumbers: string[];
}

interface RouteFareInput {
  price: number;
  baseRouteFare?: number;
  serviceClass?: string;
  serviceClasses?: ApiRouteServiceClass[];
  bus?: { capacity?: number };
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
    const routeFare = Number(route.price);
    const defaultClassName = route.serviceClass?.trim().toLocaleLowerCase()
      || (classes.length === 1 ? classes[0].name.trim().toLocaleLowerCase() : '');

    return classes.map((serviceClass) => {
      const isDefaultClass = serviceClass.name.trim().toLocaleLowerCase() === defaultClassName;
      return {
        id: serviceClass.id ?? null,
        name: serviceClass.name,
        fullRouteFare: isDefaultClass && Number.isFinite(routeFare) && routeFare > 0
          ? routeFare
          : Number(serviceClass.fullRouteFare),
        seatNumbers: serviceClass.seatNumbers
          ?? serviceClass.seats?.map((seat) => seat.seatNumber)
          ?? [],
      };
    });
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

export function getServiceClassFares(
  route: RouteFareInput
): Array<{ name: string; fare: number }> {
  const segmentFare = Number(route.price);
  const baseRouteFare = Number(route.baseRouteFare ?? route.price);
  if (!Number.isFinite(segmentFare) || !Number.isFinite(baseRouteFare)) return [];

  return resolveServiceClasses(route.serviceClasses, {
    ...route,
    price: baseRouteFare,
  })
    .map((serviceClass) => ({
      name: String(serviceClass.name || route.serviceClass || 'Standard'),
      fare: calculateServiceClassFare(
        segmentFare,
        baseRouteFare,
        serviceClass.fullRouteFare
      ),
    }))
    .filter((serviceClass) =>
      serviceClass.name.trim().length > 0 &&
      Number.isFinite(serviceClass.fare) &&
      serviceClass.fare >= 0
    );
}
