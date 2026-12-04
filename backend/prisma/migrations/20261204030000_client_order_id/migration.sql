BEGIN;

LOCK TABLE "Transaction" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "Transaction" AS existing
    JOIN "Transaction" AS legacy ON existing."id" = legacy."requestId"
    WHERE existing."id" <> legacy."id"
  ) THEN
    RAISE EXCEPTION 'Cannot preserve legacy request IDs: an ID refers to more than one transaction';
  END IF;
END $$;

ALTER TABLE "Transaction" RENAME COLUMN "requestId" TO "legacyRequestId";
ALTER TABLE "Transaction" ALTER COLUMN "legacyRequestId" DROP NOT NULL;
ALTER INDEX "Transaction_requestId_key" RENAME TO "Transaction_legacyRequestId_key";

COMMIT;
