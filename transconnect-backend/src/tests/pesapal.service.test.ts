import { mapPesapalTransactionStatus } from '../services/pesapal.service';

describe('mapPesapalTransactionStatus', () => {
  it.each([
    [0, undefined, 'INVALID'],
    [1, undefined, 'COMPLETED'],
    [2, undefined, 'FAILED'],
    [3, undefined, 'REVERSED'],
    [0, 'Pending', 'PENDING'],
    [99, undefined, 'INVALID'],
  ] as const)('maps provider code %s and description %s to %s', (code, description, expected) => {
    expect(mapPesapalTransactionStatus(code, description)).toBe(expected);
  });
});
