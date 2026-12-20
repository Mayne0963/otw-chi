CREATE INDEX "FleetMaintenanceWindow_outcome_closedAt_idx"
    ON "FleetMaintenanceWindow"("outcome", "closedAt");
CREATE INDEX "PaymentTransaction_reporting_idx"
    ON "PaymentTransaction"("provider", "status", "currency", "createdAt");
