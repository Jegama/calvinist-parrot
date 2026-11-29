-- A NULL reservation denotes work outside the shared MCP guest budget.
ALTER TABLE "ProviderCallAttempt" ADD COLUMN "mcpGuestReserveCents" integer
    CHECK ("mcpGuestReserveCents" > 0);
CREATE INDEX "ProviderCallAttempt_mcp_guest_day" ON "ProviderCallAttempt" ("startedAt")
    WHERE "mcpGuestReserveCents" IS NOT NULL;
