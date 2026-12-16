-- Only the latest Reopen can be undone. Existing requests need no backfill.
ALTER TABLE "prayerFamilyRequest" ADD COLUMN "reopenReceipt" JSONB;
ALTER TABLE "prayerPersonalRequest" ADD COLUMN "reopenReceipt" JSONB;
