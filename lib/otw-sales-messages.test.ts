import {describe,it,expect} from 'vitest';
import {buildBookingAcknowledgment,buildRecurringProposal} from './otw-sales-messages';
describe('sales drafts',()=>{
 it('does not confirm bookings or claim payment',()=>{const d=buildBookingAcknowledgment('abc');expect(d.text).toContain('pending review');expect(d.text).toContain('No payment has been collected');});
 it('labels recurring forecasts as nonbinding',()=>{const d=buildRecurringProposal({name:'Shop',forecastCents:69900,requiresQuoteReview:true,recommendation:'BUSINESS_CONTRACT_REVIEW'});expect(d.text).toContain('$699.00');expect(d.text).toContain('nonbinding');expect(d.text).toContain('verification are required');});
 it('does not pitch a recurring price to one-time customers',()=>{const d=buildRecurringProposal({name:'Customer',forecastCents:0,requiresQuoteReview:false,recommendation:'INDIVIDUAL_SERVICE'});expect(d.text).not.toContain('$0.00');expect(d.text).toContain('individual service');});
});
