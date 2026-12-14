-- CreateTable
CREATE TABLE "prayerRotation" (
    "spaceId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "startedById" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prayerRotation_pkey" PRIMARY KEY ("spaceId")
);

-- CreateTable
CREATE TABLE "prayerLog" (
    "rotationId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "familyCount" INTEGER NOT NULL,
    "requestCount" INTEGER NOT NULL,

    CONSTRAINT "prayerLog_pkey" PRIMARY KEY ("rotationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "prayerRotation_id_key" ON "prayerRotation"("id");

-- CreateIndex
CREATE INDEX "prayerLog_spaceId_confirmedAt_idx" ON "prayerLog"("spaceId", "confirmedAt");

-- AddForeignKey
ALTER TABLE "prayerRotation" ADD CONSTRAINT "prayerRotation_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "prayerFamilySpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prayerLog" ADD CONSTRAINT "prayerLog_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "prayerFamilySpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
