CREATE TYPE "ChurchSubmissionStage" AS ENUM ('reading', 'reviewing', 'saving');

CREATE TABLE "ChurchSubmissionProgress" (
    "operationId" UUID NOT NULL,
    "domain" TEXT NOT NULL,
    "receipt" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "stage" "ChurchSubmissionStage",

    CONSTRAINT "ChurchSubmissionProgress_pkey" PRIMARY KEY ("operationId")
);
