import {
  calculateClassFare,
  normalizeServiceClasses,
} from '../services/routeServiceClass.service';
import { hasPlausibleAverageRoadSpeed } from '../utils/routePricing';

describe('route service classes', () => {
  it('creates a single legacy class covering the bus when configuration is omitted', () => {
    expect(normalizeServiceClasses(undefined, 3, 'Standard', 25000)).toEqual([
      {
        name: 'Standard',
        fullRouteFare: 25000,
        seatNumbers: ['1', '2', '3'],
      },
    ]);
  });

  it('requires every seat to belong to exactly one class', () => {
    expect(() =>
      normalizeServiceClasses(
        [
          { name: 'Standard', fullRouteFare: 25000, seatNumbers: ['1', '2'] },
          { name: 'VIP', fullRouteFare: 40000, seatNumbers: ['2', '3'] },
        ],
        3,
        'Standard',
        25000
      )
    ).toThrow('Seat 2 is assigned to more than one service class');

    expect(() =>
      normalizeServiceClasses(
        [{ name: 'Standard', fullRouteFare: 25000, seatNumbers: ['1', '2'] }],
        3,
        'Standard',
        25000
      )
    ).toThrow('Seat 3 must be assigned to a service class');
  });

  it('scales a partial-route fare proportionally to the selected class fare', () => {
    expect(calculateClassFare(12000, 30000, 45000)).toBe(18000);
  });

  it('rejects legacy routes whose configured duration implies impossible bus speeds', () => {
    expect(hasPlausibleAverageRoadSpeed(344, 7)).toBe(false);
    expect(hasPlausibleAverageRoadSpeed(349, 7)).toBe(false);
    expect(hasPlausibleAverageRoadSpeed(50, 2)).toBe(false);
    expect(hasPlausibleAverageRoadSpeed(411, 480)).toBe(true);
  });
});
