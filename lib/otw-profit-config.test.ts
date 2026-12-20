import { describe, expect, it } from 'vitest';
import { getProfitConfig } from './otw-profit-config';
import { DEFAULT_PROFIT_CONFIG, estimateBookingOpportunity, calculateProfitQuote } from './otw-profit-engine';

describe('server planning assumptions', () => {
  it('preserves default rates when configuration is absent', () => {
    expect(getProfitConfig({})).toEqual(DEFAULT_PROFIT_CONFIG);
    expect(getProfitConfig({ OTW_PROFIT_CONFIG_JSON: '  ' })).toEqual(DEFAULT_PROFIT_CONFIG);
  });

  it('applies partial overrides and retains the resolved estimate snapshot', () => {
    const env = { OTW_PROFIT_CONFIG_JSON: JSON.stringify({ laborCentsPerHour: 4000, targetMargin: 0.3 }) };
    const config = getProfitConfig(env);
    const estimate = estimateBookingOpportunity({
      straightLineMiles: 10, stops: 2, frequency: 'WEEKLY', customerType: 'BUSINESS', config,
      roadRoute: { serviceMiles: 10, repositionMiles: 5, minutes: 60 },
    });
    expect(estimate.laborCents).toBe(4000);
    expect(estimate.vehicleCents).toBe(1140);
    expect(estimate.margin).toBeGreaterThanOrEqual(0.3);
    expect(estimate.config).toEqual({ ...DEFAULT_PROFIT_CONFIG, laborCentsPerHour: 4000, targetMargin: 0.3 });
    config.laborCentsPerHour = 1;
    env.OTW_PROFIT_CONFIG_JSON = '{}';
    expect(estimate.config.laborCentsPerHour).toBe(4000);
    expect(estimate.verified).toBe(true);
  });

  it.each([
    '{', 'null', '[]', '{"unknown":1}', '{"minimumCents":"100"}',
    '{"vehicleCentsPerMile":-1}', '{"adminCents":0.1}', '{"targetMargin":1}',
    '{"targetMargin":0.98}', '{"processingRate":0.9,"targetMargin":0.1}',
    '{"laborCentsPerHour":1e999}',
  ])('rejects invalid assumptions without echoing the configuration %s', (raw) => {
    expect(() => getProfitConfig({ OTW_PROFIT_CONFIG_JSON: raw })).toThrow('Invalid OTW profit configuration');
  });

  it('rejects totals beyond cent precision before price adjustment', () => {
    expect(() => calculateProfitQuote({ serviceMiles: Number.MAX_VALUE, repositionMiles: 0, minutes: 1 })).toThrow('monetary precision');
    expect(() => calculateProfitQuote({ serviceMiles: 1, repositionMiles: 0, minutes: 1, config: { minimumCents: Number.MAX_SAFE_INTEGER + 1 } })).toThrow('monetary precision');
  });
});
