CREATE TABLE "JournalReflectionLease" (
    "entryId" TEXT NOT NULL,
    "owner" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "JournalReflectionLease_pkey" PRIMARY KEY ("entryId"),
    CONSTRAINT "JournalReflectionLease_entryId_fkey"
        FOREIGN KEY ("entryId") REFERENCES "journalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
