import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { nextChatRevision } from "@/lib/chat-revision";
import { browserGuestIdSchema } from "@/lib/mcp/ownership";

// Legacy guest cookies and custom Appwrite subjects can both be UUIDs. Serialize
// their classification with transfers so a login in flight cannot claim account chats.
async function lockGuestIdentity(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`chat-guest-identity:${id}`}, 0))`;
}

export async function reserveChatAccountId(userId: string) {
  if (!browserGuestIdSchema.safeParse(userId).success) return;
  await prisma.$transaction(async tx => {
    await lockGuestIdentity(tx, userId);
    await tx.mcpAccountIdentity.createMany({ data: [{ userId }], skipDuplicates: true });
  });
}

export async function transferGuestChatsToUser(guestId: string, appwriteUserId: string) {
  if (!browserGuestIdSchema.safeParse(guestId).success || !appwriteUserId || guestId === appwriteUserId) {
    return;
  }

  await prisma.$transaction(async tx => {
    await lockGuestIdentity(tx, guestId);
    await tx.$executeRaw`
      UPDATE "chatHistory" SET "userId" = ${appwriteUserId}, "modifiedAt" = ${nextChatRevision}
      WHERE "userId" = ${guestId} AND NOT starts_with("id", 'mcp1_')
        AND NOT EXISTS (SELECT 1 FROM "McpAccountIdentity" WHERE "userId" = ${guestId})
    `;
  });
}
