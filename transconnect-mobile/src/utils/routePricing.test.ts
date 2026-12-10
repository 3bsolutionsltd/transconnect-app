import { describe, expect, it } from '@jest/globals';
import { calculateClassSegmentFare, getSearchFareOverrides } from './routePricing';

describe('mobile route fare calculations', () => {
  it('keeps the selected segment fare when full route details are refreshed', () => {
    expect(getSearchFareOverrides(
      { price: 20000, baseRouteFare: 40000 },
      { price: 40000 }
    )).toEqual({ price: 20000, baseRouteFare: 40000 });
  });

  it('uses the fetched full-route fare when search data has no base fare', () => {
    expect(getSearchFareOverrides(
      { price: 20000 },
      { price: 40000 }
    )).toEqual({ price: 20000, baseRouteFare: 40000 });
  });

  it('scales each class fare to the selected segment before summing tickets', () => {
    const ticketFares = [1, 2, 3].map(() => calculateClassSegmentFare(20000, 40000, 40000));
    expect(ticketFares).toEqual([20000, 20000, 20000]);
    expect(ticketFares.reduce((total, fare) => total + fare, 0)).toBe(60000);
    expect(calculateClassSegmentFare(20000, 40000, 60000)).toBe(30000);
  });
});
