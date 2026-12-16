CREATE TABLE "ChurchSubmission" (
    "domain" TEXT NOT NULL,
    "operationId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChurchSubmission_pkey" PRIMARY KEY ("domain")
);

-- Older listings retain their full URLs, including alternate spellings of a domain.
CREATE INDEX "church_domain_idx" ON "church" (
    (regexp_replace(rtrim(substring(lower("website") FROM '^(?:https?://)?(?:[^/?#]*@)?(\[[^]]+\]|[^:/?#]+)'), '.'), '^www[.]', ''))
);
