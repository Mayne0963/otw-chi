import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { config } from '@/tests/fixtures/otw-config';
import { estimateBookingOpportunity } from './otw-profit-engine';

describe('OTW planning estimate', () => {
  it('identifies recurring opportunities without claiming verified mileage', () => {
    const q = estimateBookingOpportunity({ straightLineMiles: 10, stops: 2, frequency: 'DAILY', customerType: 'BUSINESS', config });
    expect(q).toMatchObject({ verified: false, monthlyJobs: 22, publishedCents: 5400, priceCents: 5400, membershipReview: true, consolidationReview: true });
    expect(q.potentialMonthlyRevenueCents).toBe(118800);
  });
  it('uses the full road route for cost and only service miles for price', () => {
    const q = estimateBookingOpportunity({ straightLineMiles: 1, stops: 2, frequency: 'ONCE', customerType: 'PERSONAL', config, roadRoute: { serviceMiles: 8, repositionMiles: 50, drivingMinutes: 120 } });
    expect(q).toMatchObject({ verified: true, publishedCents: 3900 });
    expect(q).toMatchObject({ priceCents: 3900, belowFloor: true, route: { drivingMiles: 58, drivingMinutes: 120 } });
    expect(q.recommendedCents).toBeGreaterThan(3900);
    expect(q.costs.drivingMiles).toBe(58);
  });
});
