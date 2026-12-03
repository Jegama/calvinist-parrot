import type { Prisma, PrismaClient } from "@prisma/client";

export const MCP_GUEST_RETRY_HOURS = 24;
export const MCP_GUEST_CLEANUP_BATCH_SIZE = 250;

// The creation event and guest transcript commit together. This content-free
// receipt survives transcript deletion, so a late retry cannot start a paid call.
export async function guestRetryWindow(db: Pick<Prisma.TransactionClient, "$queryRaw">, chatId: string, operationId: string) {
  const [creation] = await db.$queryRaw<{ expired: boolean }[]>`
    SELECT "occurredAt" <= (statement_timestamp() AT TIME ZONE 'UTC') -
      ${MCP_GUEST_RETRY_HOURS}::int * interval '1 hour' AS expired
    FROM "ChatAnalyticsEvent"
    WHERE "chatId" = ${chatId} AND "operationId" = ${operationId}
      AND kind = 'created' AND channel = 'mcp' AND "actorKind" = 'guest'`;
  if (!creation) return "new";
  return creation.expired ? "expired" : "open";
}

export async function deleteExpiredGuestChats(db: Pick<PrismaClient, "$transaction">) {
  return db.$transaction(async tx => {
    // Allow a request accepted just before expiry to finish and read its reply.
    // A live lease also protects the exceptional case of a delayed worker.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT chat.id FROM "chatHistory" chat
      JOIN "ChatAnalyticsEvent" event ON event."chatId" = chat.id
        AND event.kind = 'created' AND event.channel = 'mcp' AND event."actorKind" = 'guest'
        AND event."operationId" = encode(sha256(convert_to(chat.id, 'UTF8') ||
          decode('00', 'hex') || convert_to(chat."creationRequestId", 'UTF8')), 'hex')
      WHERE chat."startedViaMcp" AND starts_with(chat."userId", 'mcp-guest:')
        AND event."occurredAt" <= (statement_timestamp() AT TIME ZONE 'UTC') -
          ${MCP_GUEST_RETRY_HOURS}::int * interval '1 hour' - interval '5 minutes'
        AND NOT EXISTS (SELECT 1 FROM "McpChatLease" lease WHERE lease."chatId" = chat.id
          AND lease."expiresAt" > (statement_timestamp() AT TIME ZONE 'UTC'))
      ORDER BY event."occurredAt", chat.id
      LIMIT ${MCP_GUEST_CLEANUP_BATCH_SIZE}
      FOR UPDATE OF chat SKIP LOCKED`;
    const ids = rows.map(row => row.id);
    if (!ids.length) return 0;
    await tx.chatMessage.deleteMany({ where: { chatId: { in: ids } } });
    const deleted = await tx.chatHistory.deleteMany({ where: { id: { in: ids } } });
    return deleted.count;
  });
}
