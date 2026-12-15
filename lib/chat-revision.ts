import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

// History uses the stored UTC millisecond as a revision. Advance from the
// locked row even if concurrent writers share a clock tick or the clock regresses.
export const nextChatRevision = Prisma.sql`GREATEST(
  "modifiedAt" + interval '1 millisecond', clock_timestamp() AT TIME ZONE 'UTC'
)`;

export function advanceChatRevision(tx: Prisma.TransactionClient, chatId: string) {
  return tx.$executeRaw`UPDATE "chatHistory" SET "modifiedAt" = ${nextChatRevision} WHERE id = ${chatId}`;
}

// A reader can rename the conversation while its suggested title is generated.
export function updateGeneratedTitle(chatId: string, expectedName: string, title: string) {
  return prisma.$executeRaw`
    UPDATE "chatHistory" SET "conversationName" = ${title}, "modifiedAt" = ${nextChatRevision}
    WHERE id = ${chatId} AND "conversationName" = ${expectedName}
  `;
}
