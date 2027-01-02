import { afterEach, describe, expect, it, vi } from 'vitest';
import { calculatePriceBreakdownCents, getPriceTable } from './pricing';

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const total = (serviceType: 'FOOD' | 'STORE' | 'FRAGILE' | 'CONCIERGE' | 'RIDE', miles: number) =>
  calculatePriceBreakdownCents({ serviceType, miles }).totalCents;

describe('customer prices', () => {
  it('charges the approved price for an 8-mile trip', () => {
    expect([total('FOOD', 8), total('STORE', 8), total('FRAGILE', 8), total('CONCIERGE', 8), total('RIDE', 8)])
      .toEqual([3500, 3500, 4100, 4400, 3000]);
  });
  it('never charges less than the minimum, even with a waived fee or bad distance', () => {
    expect(total('FOOD', 0.5)).toBe(2000);
    expect(total('FOOD', Number.NaN)).toBe(2000);
    expect(calculatePriceBreakdownCents({ serviceType: 'FOOD', miles: 3, waiveServiceFee: true }).totalCents).toBe(2000);
  });
  it('changes only the prices named in the setting', () => {
    vi.stubEnv('OTW_PRICE_TABLE_JSON', '{"FOOD":{"perMile":325}}');
    expect(total('FOOD', 8)).toBe(3700);
    expect(total('STORE', 8)).toBe(3500);
  });
  it.each(['not json', '{"FOOD":{"perMile":-1}}', '{"FOOD":{"perMile":3.25}}', '{"FOOD":{"permile":325}}', '{"PIZZA":{}}'])(
    'keeps the built-in prices when the setting is wrong: %s', (raw) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(getPriceTable(raw)).toEqual(getPriceTable(''));
    });
});
