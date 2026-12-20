import { describe, it, expect } from 'vitest';
import { calculateProfitQuote, estimateBookingOpportunity } from './otw-profit-engine';
describe('OTW profit engine', () => {
  it('covers all allocated costs and target margin', () => {
    const q = calculateProfitQuote({serviceMiles:12,repositionMiles:6,minutes:45});
    expect(q.vehicleCents).toBe(1368);
    expect(q.laborCents).toBe(1875);
    expect(q.priceCents).toBe(4512);
    expect(q.profitCents).toBe(q.priceCents-q.operatingCents-q.processingCents);
    expect(q.margin).toBeGreaterThanOrEqual(.2);
  });
  it('enforces minimum price', () => {
    expect(calculateProfitQuote({serviceMiles:0,repositionMiles:0,minutes:0}).priceCents).toBe(2499);
  });
  it('rejects invalid inputs', () => {
    expect(()=>calculateProfitQuote({serviceMiles:-1,repositionMiles:0,minutes:0})).toThrow();
    expect(()=>calculateProfitQuote({serviceMiles:1,repositionMiles:0,minutes:0,config:{targetMargin:.98}})).toThrow();
  });
  it('identifies recurring opportunities without claiming verified mileage', () => {
    const q=estimateBookingOpportunity({straightLineMiles:10,stops:2,frequency:'DAILY',customerType:'BUSINESS'});
    expect(q.verified).toBe(false);
    expect(q.monthlyJobs).toBe(22);
    expect(q.potentialMonthlyRevenueCents).toBe(q.priceCents*22);
    expect(q.membershipReview).toBe(true);
    expect(q.consolidationReview).toBe(true);
  });
});
