import { Prisma } from '@prisma/client';

export interface ServiceClassInput {
  name: string;
  fullRouteFare: number;
  seatNumbers: string[];
}

export function normalizeDefaultServiceClassFare<T extends { name: string; fullRouteFare: number }>(
  serviceClasses: T[],
  defaultServiceClassName: string | null | undefined,
  routeFare: number
): T[] {
  if (serviceClasses.length === 0 || !Number.isFinite(routeFare) || routeFare <= 0) {
    return serviceClasses;
  }

  const defaultClassName = defaultServiceClassName?.trim().toLocaleLowerCase()
    || (serviceClasses.length === 1 ? serviceClasses[0].name.trim().toLocaleLowerCase() : '');

  if (!defaultClassName) return serviceClasses;

  return serviceClasses.map((serviceClass) =>
    serviceClass.name.trim().toLocaleLowerCase() === defaultClassName
      ? { ...serviceClass, fullRouteFare: routeFare }
      : serviceClass
  );
}

export function normalizeServiceClasses(
  input: unknown,
  capacity: number,
  fallbackName: string,
  fallbackFare: number
): ServiceClassInput[] {
  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new Error('Route bus must have at least one seat');
  }

  const rawClasses = input === undefined
    ? [{
        name: fallbackName.trim() || 'Standard',
        fullRouteFare: fallbackFare,
        seatNumbers: Array.from({ length: capacity }, (_, index) => String(index + 1)),
      }]
    : input;

  if (!Array.isArray(rawClasses) || rawClasses.length === 0 || rawClasses.length > 12) {
    throw new Error('Provide between 1 and 12 service classes');
  }

  const names = new Set<string>();
  const assignedSeats = new Set<string>();
  const serviceClasses = rawClasses.map((serviceClass, index) => {
    if (!serviceClass || typeof serviceClass !== 'object') {
      throw new Error(`Service class ${index + 1} is invalid`);
    }

    const candidate = serviceClass as Record<string, unknown>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const fullRouteFare = Number(candidate.fullRouteFare);
    const nameKey = name.toLocaleLowerCase();

    if (!name || name.length > 40) {
      throw new Error(`Service class ${index + 1} must have a name up to 40 characters`);
    }
    if (names.has(nameKey)) {
      throw new Error(`Service class name "${name}" is duplicated`);
    }
    if (!Number.isFinite(fullRouteFare) || fullRouteFare <= 0) {
      throw new Error(`Service class "${name}" must have a fare greater than zero`);
    }
    if (!Array.isArray(candidate.seatNumbers) || candidate.seatNumbers.length === 0) {
      throw new Error(`Service class "${name}" must include at least one seat`);
    }

    names.add(nameKey);
    const seatNumbers = candidate.seatNumbers.map((value) => {
      const seatNumber = String(value).trim();
      const numericSeat = Number(seatNumber);
      if (!/^[1-9]\d*$/.test(seatNumber) || numericSeat > capacity) {
        throw new Error(`Service class "${name}" contains invalid seat "${seatNumber}"`);
      }
      if (assignedSeats.has(seatNumber)) {
        throw new Error(`Seat ${seatNumber} is assigned to more than one service class`);
      }
      assignedSeats.add(seatNumber);
      return seatNumber;
    });

    return { name, fullRouteFare, seatNumbers };
  });

  if (assignedSeats.size !== capacity) {
    const unassignedSeat = Array.from({ length: capacity }, (_, index) => String(index + 1))
      .find((seatNumber) => !assignedSeats.has(seatNumber));
    throw new Error(`Seat ${unassignedSeat} must be assigned to a service class`);
  }

  return serviceClasses;
}

export async function replaceServiceClasses(
  tx: Prisma.TransactionClient,
  routeId: string,
  serviceClasses: ServiceClassInput[]
): Promise<void> {
  await tx.routeServiceClass.deleteMany({ where: { routeId } });

  for (const serviceClass of serviceClasses) {
    await tx.routeServiceClass.create({
      data: {
        routeId,
        name: serviceClass.name,
        fullRouteFare: serviceClass.fullRouteFare,
        seats: {
          create: serviceClass.seatNumbers.map((seatNumber) => ({
            routeId,
            seatNumber,
          })),
        },
      },
    });
  }
}

export function calculateClassFare(
  segmentFare: number,
  routeFare: number,
  classFullRouteFare: number
): number {
  if (routeFare <= 0 || classFullRouteFare === routeFare) {
    return segmentFare;
  }

  return Math.round((segmentFare * classFullRouteFare) / routeFare);
}
