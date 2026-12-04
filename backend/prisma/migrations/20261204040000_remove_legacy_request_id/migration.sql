BEGIN;

LOCK TABLE "Transaction" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Transaction" WHERE "legacyRequestId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot remove legacy request IDs while historical transactions still depend on them';
  END IF;
END $$;

ALTER TABLE "Transaction" DROP COLUMN "legacyRequestId";

COMMIT;
