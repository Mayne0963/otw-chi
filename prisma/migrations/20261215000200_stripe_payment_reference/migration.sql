-- Historical transactions may lack a provider ID or contain duplicates.
-- Do not rewrite them without reconciliation against Stripe.
ALTER TABLE "PaymentTransaction" ADD COLUMN "stripeReference" TEXT;
CREATE UNIQUE INDEX "PaymentTransaction_stripeReference_key" ON "PaymentTransaction"("stripeReference");
