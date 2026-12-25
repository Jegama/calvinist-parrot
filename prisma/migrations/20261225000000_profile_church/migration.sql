ALTER TABLE "userProfile" ADD COLUMN "churchId" TEXT;

CREATE INDEX "userProfile_churchId_idx" ON "userProfile"("churchId");

ALTER TABLE "userProfile" ADD CONSTRAINT "userProfile_churchId_fkey"
    FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE SET NULL ON UPDATE CASCADE;
