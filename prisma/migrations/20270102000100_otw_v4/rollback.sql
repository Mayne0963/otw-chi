-- Manual rollback. Run only after exporting these tables: it deletes quotes, credit history and advances.
-- The five added "DriverComplianceKind" values stay; PostgreSQL cannot drop them and unused values are harmless.
DROP TABLE "MayneCreditEntry", "MayneCreditOperation", "MayneCreditLot", "ExtendAdvance", "ExtendAccount",
  "ServiceQuote", "CustomerPreference", "OtwAuditEvent", "OtwConfigVersion";
