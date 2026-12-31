import {
  calculateServiceClassFare,
  getServiceClassFares,
  resolveServiceClasses,
} from '../../src/lib/routeServiceClassPricing';

describe('route service class pricing', () => {
  it('uses the route fare for the default class when stored class fare is inconsistent', () => {
    const [standard, vip] = resolveServiceClasses(
      [
        { id: 'standard', name: 'Standard', fullRouteFare: 18000 },
        { id: 'vip', name: 'VIP', fullRouteFare: 240000 },
      ],
      { price: 180000, serviceClass: 'Standard' }
    );

    expect(standard.fullRouteFare).toBe(180000);
    expect(calculateServiceClassFare(180000, 180000, standard.fullRouteFare)).toBe(180000);
    expect(vip.fullRouteFare).toBe(240000);
  });

  it('lists the route fare for a full-route search and preserves proportional stop fares', () => {
    const route = {
      price: 180000,
      baseRouteFare: 180000,
      serviceClass: 'Standard',
      serviceClasses: [
        { id: 'standard', name: 'Standard', fullRouteFare: 18000 },
        { id: 'vip', name: 'VIP', fullRouteFare: 240000 },
      ],
    };

    expect(getServiceClassFares(route)).toEqual([
      { name: 'Standard', fare: 180000 },
      { name: 'VIP', fare: 240000 },
    ]);
    expect(getServiceClassFares({ ...route, price: 18000 })).toEqual([
      { name: 'Standard', fare: 18000 },
      { name: 'VIP', fare: 24000 },
    ]);
  });
});
