import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { verifyQaEnvironment, verifyInvoiceFixture, forwardInvoiceEvent } from './stripe-invoice-guards.mjs';
const stripe = new Stripe('sk_test_fixture');
const secret = 'whsec_fixture';
const invoice = {id:'in_fixture', metadata:{purpose:'business_membership_invoice_request'}};
function input(change={}) {
 const body=Buffer.from(JSON.stringify({id:'evt_fixture',type:'invoice.paid',livemode:false,data:{object:invoice},...change}));
 return {stripe,body,signature:stripe.webhooks.generateTestHeaderString({payload:body.toString(),secret}),listenerSecret:secret,webhookSecret:secret,invoiceId:invoice.id,origin:'https://otw-fixture.vercel.app',oidcToken:'fixture'};
}
test('preserves original signed payload and rejects live, foreign and invalid events', async()=>{
 const original=input(); let sent=0;
 const send=async(url,options)=>{sent++;assert.equal(url,original.origin+'/api/stripe/webhook');assert.equal(options.body,original.body);assert.equal(options.headers['Stripe-Signature'],original.signature);assert.equal(options.redirect,'error');return {ok:true,status:200};};
 assert.equal((await forwardInvoiceEvent(original,send)).outcome,'forwarded');
 for(const unsafe of [input({livemode:true}),input({account:'acct_other'}),input({type:'payment_intent.succeeded'}),{...input(),signature:'invalid'},{...input(),webhookSecret:'different'}]) assert.notEqual((await forwardInvoiceEvent(unsafe,send)).status,200);
 assert.equal((await forwardInvoiceEvent(input({data:{object:{...invoice,id:'in_other'}}}),send)).outcome,'ignored_other_invoice');assert.equal(sent,1);
});
test('handles newer invoice payment events and sanitized transport failures',async()=>{
 assert.equal((await forwardInvoiceEvent(input({type:'invoice_payment.paid',data:{object:{invoice:'in_fixture'}}}),async()=>({ok:true,status:200}))).outcome,'forwarded');
 assert.equal((await forwardInvoiceEvent(input(),async()=>({ok:false,status:503}))).outcome,'target_rejected');
 assert.equal((await forwardInvoiceEvent(input(),async()=>{throw Error('sensitive');})).outcome,'transport_failed');
});
test('rejects production deployment and unreleased fixture',()=>{
 assert.throws(()=>verifyQaEnvironment({OTW_QA_PREVIEW_URL:'https://ontheeway.com'},{}));
 assert.throws(()=>verifyInvoiceFixture({}, {}, {}));
});
const env = {
 OTW_QA_PREVIEW_URL:'https://otw-fixture.vercel.app',OTW_QA_DEPLOYMENT_ID:'dpl_fixture',OTW_QA_INVOICE_ID:'in_fixture',
 OTW_SYNTHETIC_STAGING:'true',OTW_STAGING_DB_NAME:'otw_synthetic_staging',OTW_STAGING_DB_HOST:'db.example.invalid',
 DATABASE_URL:'postgresql://qa:qa@db.example.invalid/otw_synthetic_staging',DIRECT_URL:'postgresql://qa:qa@db.example.invalid/otw_synthetic_staging',
 OTW_STAGING_AUTH_HOST:'auth.example.invalid',NEON_AUTH_BASE_URL:'https://auth.example.invalid',NEXT_PUBLIC_NEON_AUTH_URL:'https://auth.example.invalid',VITE_NEON_AUTH_URL:'https://auth.example.invalid',
 OTW_DELIVERY_OPERATIONS_ACTIVE:'false',OTW_MEMBERSHIP_SALES_ACTIVE:'false',STRIPE_SECRET_KEY:'sk_test_fixture',NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:'pk_test_fixture',
 STRIPE_WEBHOOK_SECRET:secret,VERCEL_OIDC_TOKEN:'fixture',OTW_STAGING_STRIPE_VALID_UNTIL:'2030-01-01T00:00:00Z',
};
const deployment={name:'otw-chi',target:'preview',readyState:'READY',id:'dpl_fixture',url:'otw-fixture.vercel.app'};
test('requires exact deployment and rejects unsafe environment bindings',()=>{
 assert.equal(verifyQaEnvironment(env,deployment,0),env.OTW_QA_PREVIEW_URL);
 for(const change of [{VERCEL_ENV:'production'},{STRIPE_SECRET_KEY:'sk_live_fixture'},{DATABASE_URL:'postgresql://qa:qa@production.invalid/neondb'},{DIRECT_URL:env.DIRECT_URL+'?host=production.invalid'},{RESEND_API_KEY:'enabled'},{OTW_STAGING_STRIPE_VALID_UNTIL:'invalid'},{OTW_QA_INVOICE_ID:'other'},{VERCEL_OIDC_TOKEN:''}]) assert.throws(()=>verifyQaEnvironment({...env,...change},deployment,0));
 for(const change of [{target:'production'},{name:'other'},{readyState:'BUILDING'},{id:'other'},{url:'other.vercel.app'}]) assert.throws(()=>verifyQaEnvironment(env,{...deployment,...change},0));
});
const delivery={releasedAt:new Date(),livemode:false,stripeInvoiceId:'in_fixture',stripeCustomerId:'cus_fixture',
 invoiceRequest:{id:'req',userId:'owner',stripeInvoiceId:'in_fixture',user:{email:'qa-owner@example.invalid'},primaryContactEmail:'qa-owner@example.invalid'},
 agreement:{testMode:true,acceptedAt:new Date(),ownerUserId:'owner',acceptedByUserId:'owner',terms:'SYNTHETIC TEST ONLY. Limited fixture.',monthlyAmountCents:69900}};
const providerInvoice={...invoice,customer:'cus_fixture',livemode:false,currency:'usd',total:69900,status:'open',auto_advance:false,collection_method:'send_invoice',metadata:{requestId:'req',purpose:'business_membership_invoice_request'}};
const customer={id:'cus_fixture',livemode:false,email:'qa-owner@example.invalid',metadata:{requestId:'req'}};
test('requires released synthetic owner-bound agreement and provider invoice',()=>{
 verifyInvoiceFixture(delivery,providerInvoice,customer);
 for(const change of [{releasedAt:null},{livemode:true},{agreement:{...delivery.agreement,acceptedByUserId:'other'}},{invoiceRequest:{...delivery.invoiceRequest,userId:null}}]) assert.throws(()=>verifyInvoiceFixture({...delivery,...change},providerInvoice,customer));
 for(const change of [{livemode:true},{total:1},{auto_advance:true},{customer:'other'},{status:'draft'}]) assert.throws(()=>verifyInvoiceFixture(delivery,{...providerInvoice,...change},customer));
 assert.throws(()=>verifyInvoiceFixture(delivery,providerInvoice,{...customer,email:'real@example.com'}));
});
