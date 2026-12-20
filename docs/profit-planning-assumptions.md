# Preliminary profitability assumptions

The server reads optional OTW_PROFIT_CONFIG_JSON when estimating inactive delivery requests. Leave it unset to retain existing defaults. Set a JSON object with only the values being changed, for example `{"laborCentsPerHour":4000,"targetMargin":0.3}`. This example is synthetic and does not recommend or authorize a commercial rate change.

Supported keys are vehicleCentsPerMile, laborCentsPerHour, adminCents, processingRate, processingFixedCents, targetMargin and minimumCents. Rates and margin are decimal fractions. Fixed amounts are integer cents. Costs must be finite and nonnegative. Processing rate plus target margin must be below one. Unknown keys, invalid JSON and unsafe calculated cent totals are rejected. Do not prefix this variable with NEXT_PUBLIC.

The existing vehicle rate includes vehicle cost allocation. Do not add overlapping fuel, depreciation or maintenance costs to that rate without an allocation review. This configuration does not add separate actual expense categories. Planned cost and revenue remain estimates.

Each saved lead retains the resolved configuration and calculation in metadata.profitEstimate. Changing configuration affects new estimates. Retrying the same lead returns its saved price. The existing two-minute duplicate window still applies. Unverified road fallback stays explicitly unverified. Passenger and roadside preliminary leads retain no price.

Validate proposed changes in isolated Preview and compare snapshot arithmetic to input costs before any separately authorized production configuration change. Roll back by removing the override or restoring its prior JSON. Historical snapshots remain unchanged. Invalid configuration currently returns a request failure and saves no lead, so deployment validation must include an inactive delivery request.

Evidence includes lib/otw-profit-config.test.ts and tests/booking-road.integration.ts. There is no schema migration. Existing membership names, pricing and benefits are unchanged.
