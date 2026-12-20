type Opportunity = { priceCents:number; potentialMonthlyRevenueCents:number; potentialMonthlyProfitCents:number; monthlyJobs:number; verified:boolean };
export function qualifyRevenueLead(input:{customerType:string; frequency:string; opportunity:Opportunity}) {
 const q=input.opportunity;
 const recurring=q.monthlyJobs>0;
 const business=input.customerType==='BUSINESS';
 const score=Math.min(100,(business?25:10)+(recurring?25:0)+(q.potentialMonthlyRevenueCents>=69900?25:q.potentialMonthlyRevenueCents>=9900?15:0)+(q.verified?15:0)+(q.potentialMonthlyProfitCents>0?10:0));
 const recommendation=!recurring?'INDIVIDUAL_SERVICE':business?'BUSINESS_CONTRACT_REVIEW':q.potentialMonthlyRevenueCents>=9900?'PERSONAL_MEMBERSHIP_REVIEW':'RECURRING_PAY_PER_SERVICE';
 return {version:1,score,priority:score>=75?'HIGH':score>=45?'MEDIUM':'STANDARD',recommendation,stage:'NEW',requiresQuoteReview:!q.verified,forecastCents:q.potentialMonthlyRevenueCents,forecastProfitCents:q.potentialMonthlyProfitCents,contractedRevenueCents:0,collectedRevenueCents:0,followUpRequired:true};
}
