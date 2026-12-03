import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatOperationId } from "@/lib/chat-analytics";
import { deleteExpiredGuestChats, guestRetryWindow } from "@/lib/mcp/retention";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL :
  process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

describe.skipIf(!databaseUrl)("MCP guest transcript retention", () => {
  const schema = `mcp_retention_${randomUUID().replaceAll("-", "")}`;
  let db: PrismaClient;
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    connection.searchParams.set("options", `-c search_path=${schema}`);
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: connection.href }, { schema }) });
    await db.$executeRaw`CREATE SCHEMA ${Prisma.raw(schema)}`;
    for (const table of ["chatHistory", "chatMessage", "McpChatLease", "ChatAnalyticsEvent"]) {
      const name = Prisma.raw(`"${table}"`);
      await db.$executeRaw`CREATE TABLE ${name} (LIKE public.${name} INCLUDING ALL)`;
    }
    await db.$executeRaw`ALTER TABLE "chatMessage" ADD FOREIGN KEY ("chatId") REFERENCES "chatHistory"(id) ON DELETE RESTRICT`;
    await db.$executeRaw`ALTER TABLE "McpChatLease" ADD FOREIGN KEY ("chatId") REFERENCES "chatHistory"(id) ON DELETE CASCADE`;
  });
  afterAll(async () => {
    await db.$executeRaw`DROP SCHEMA ${Prisma.raw(schema)} CASCADE`;
    await db.$disconnect();
  });

  async function seed(ageMinutes: number, channel = "mcp", actorKind = "guest") {
    const id = `mcp1_${randomUUID()}`;
    const requestId = randomUUID();
    const operationId = chatOperationId(id, requestId);
    const occurredAt = new Date(Date.now() - ageMinutes * 60_000);
    const userId = channel === "mcp" && actorKind === "guest" ? `mcp-guest:${randomUUID()}` : randomUUID();
    await db.chatHistory.create({ data: {
      id, userId, creationRequestId: requestId, createdAt: occurredAt, startedViaMcp: channel === "mcp",
      conversationName: "Test", category: "", issue_type: "", subcategory: "",
      messages: { create: [{ sender: "user", content: "fixture", requestId }, { sender: "parrot", content: "answer", requestId }] },
    } });
    await db.chatAnalyticsEvent.create({ data: { chatId: id, operationId, kind: "created", channel, actorKind, occurredAt, accountId: actorKind === "account" ? userId : null } });
    return { id, operationId };
  }

  it("expires completed guest transcripts, preserves live leases and isolates account and website history", async () => {
    const expired = await seed(25 * 60);
    const recent = await seed(23 * 60);
    const grace = await seed(24 * 60 + 1);
    const account = await seed(90 * 60, "mcp", "account");
    const web = await seed(90 * 60, "web");
    const running = await seed(25 * 60);
    await db.mcpChatLease.create({ data: { chatId: running.id, holder: "live", expiresAt: new Date(Date.now() + 240_000) } });
    expect(await guestRetryWindow(db, recent.id, recent.operationId)).toBe("open");
    expect(await guestRetryWindow(db, grace.id, grace.operationId)).toBe("expired");
    expect(await guestRetryWindow(db, expired.id, randomUUID())).toBe("new");
    expect(await deleteExpiredGuestChats(db)).toBe(1);
    expect(await db.chatMessage.count({ where: { chatId: expired.id } })).toBe(0);
    expect(await guestRetryWindow(db, expired.id, expired.operationId)).toBe("expired");
    expect(await db.chatHistory.count()).toBe(5);
    for (const other of [recent, grace, account, web, running]) {
      expect(await db.chatMessage.count({ where: { chatId: other.id } })).toBe(2);
    }
    await db.mcpChatLease.update({ where: { chatId: running.id }, data: { expiresAt: new Date(0) } });
    expect(await deleteExpiredGuestChats(db)).toBe(1);
    expect(await deleteExpiredGuestChats(db)).toBe(0);
    expect(await db.mcpChatLease.count()).toBe(0);
  });
});
