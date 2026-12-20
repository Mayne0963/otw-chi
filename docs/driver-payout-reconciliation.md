# Driver payout reconciliation

An active reservation is deducted from available earnings even if Stripe returns an uncertain result. The admin can release an unsubmitted manual reservation. Once a Stripe transfer is claimed, the reservation stays in processing until trustworthy provider evidence is available.

## Prepare a controlled Stripe transfer

Stripe transfer initiation defaults to disabled. Verify the destination using a controlled Connect sandbox before approving live activation. Set the account binding for the individual driver and confirm the account's Stripe metadata has the matching OTW driver ID. Confirm the Stripe transfer capability in the recipient configuration. Hosted synthetic Preview keeps transfers disabled. A transfer credits the connected Stripe balance. Bank payout remains a separate provider event.

The transfer uses the driver payout ID as its transfer group and stores the payout and driver IDs in Stripe metadata. The database claims the payout exactly once before the provider call. Manual settlement cannot override that claim. Use the same provider correlation in incident notes without copying secret keys or driver email addresses.

## Resolve a held reservation

1. From the payout list select **Check Stripe transfer**. The check reads Stripe and marks the payout paid only for a single matching unreversed USD transfer. It compares the driver, payout, destination and amount. It never sends another transfer.
2. If the check cannot confirm payment, review the Stripe account and group with authorized operations staff. A missing list result alone does not prove that no money moved. Preserve the reservation until the provider outcome is conclusive. If the original destination mapping changed, verify the original account and provider evidence before making any adjustment.
3. For historical payouts issued before transfer groups were recorded, compare provider records and payout metadata manually. Historical duplicate reservations require reconciliation before further transfers. Record the provider reference and obtain authorization before editing the live ledger or releasing a held balance.
