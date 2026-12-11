BEGIN;

ALTER TABLE "chatHistory"
  ADD COLUMN "sharedFromChatId" TEXT,
  ADD COLUMN "sharedFromSnapshotId" UUID;
CREATE UNIQUE INDEX "chatHistory_userId_sharedFromSnapshotId_key"
  ON "chatHistory" ("userId", "sharedFromSnapshotId");

ALTER TABLE "chatMessage" ADD COLUMN "sharedContext" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ChatShare" (
  "chatId" TEXT PRIMARY KEY REFERENCES "chatHistory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "snapshotId" UUID NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "messages" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "ChatShare_tokenHash_key" ON "ChatShare"("tokenHash");

COMMIT;
