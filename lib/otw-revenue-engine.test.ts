import {describe,it,expect} from 'vitest';
import {qualifyRevenueLead} from './otw-revenue-engine';
const opportunity={priceCents:5000,potentialMonthlyRevenueCents:110000,potentialMonthlyProfitCents:22000,monthlyJobs:22,verified:true};
describe('Revenue Engine',()=>{
 it('prioritizes recurring business leads without counting sales',()=>{
 const q=qualifyRevenueLead({customerType:'BUSINESS',frequency:'DAILY',opportunity});
 expect(q.priority).toBe('HIGH');
 expect(q.recommendation).toBe('BUSINESS_CONTRACT_REVIEW');
 expect(q.forecastCents).toBe(110000);
 expect(q.contractedRevenueCents).toBe(0);
 expect(q.collectedRevenueCents).toBe(0);
 });
 it('requires review for unverified estimates',()=>{
 expect(qualifyRevenueLead({customerType:'PERSONAL',frequency:'WEEKLY',opportunity:{...opportunity,verified:false}}).requiresQuoteReview).toBe(true);
 });
 it('does not force memberships on one-time customers',()=>{
 expect(qualifyRevenueLead({customerType:'PERSONAL',frequency:'ONCE',opportunity:{...opportunity,monthlyJobs:0,potentialMonthlyRevenueCents:0,potentialMonthlyProfitCents:0}}).recommendation).toBe('INDIVIDUAL_SERVICE');
 });
});
