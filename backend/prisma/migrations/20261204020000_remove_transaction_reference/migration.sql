BEGIN;

LOCK TABLE "Transaction" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Transaction" WHERE "reference" IS DISTINCT FROM "id"::text
  ) THEN
    RAISE EXCEPTION 'Cannot remove Transaction.reference: existing references differ from transaction IDs';
  END IF;
END $$;

ALTER TABLE "Transaction" DROP COLUMN "reference";

COMMIT;
