const money=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
export function buildBookingAcknowledgment(id:string){
 return {subject:'OTW service request received',text:'Thank you for choosing OTW. We received your service request (reference '+id+'). Your requested date and price are pending review and operational confirmation. No payment has been collected for this request. We will contact you regarding next steps.'};
}
export function buildRecurringProposal(input:{name:string;forecastCents:number;requiresQuoteReview:boolean;recommendation:string}){
 const recurring=input.forecastCents>0;
 return {subject:'Your OTW service proposal',text:['Hello '+(input.name.trim()||'there')+',','Thank you for considering OTW as your local logistics and concierge partner.',recurring?'Based on your requested frequency, the preliminary monthly service estimate is '+money(input.forecastCents)+'.':'We would like to confirm your individual service requirements before preparing a quote.',input.requiresQuoteReview?'Route and pricing verification are required.':'Final route, availability and pricing remain subject to review.',recurring?'We can discuss a recurring schedule and suitable service agreement.':'We can discuss your preferred service date.','This is a nonbinding proposal, not a confirmed booking or subscription. No payment is requested. Service is subject to operational readiness and written confirmation.','OTW — Your business moves. We handle the miles.'].join('\n\n')};
}
