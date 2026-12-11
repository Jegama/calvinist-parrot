import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";

import { acquireChatCreationLocks } from "@/lib/api/handlers/request-persistence-lock";
import { getAuthenticatedUserId } from "@/lib/auth";
import { recordChatEvents } from "@/lib/chat-analytics";
import { reserveChatAccountId } from "@/lib/chat-transfer";
import { deterministicConversationTitle } from "@/lib/chat-title";
import prisma from "@/lib/prisma";
import { sharedMessagesSchema, snapshotTranscript } from "@/lib/shared-transcript";

const shareLifetime = 30 * 24 * 60 * 60 * 1000;
const tokenRequest = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const linkAction = z.strictObject({ action: z.enum(["create", "regenerate"]) });
const unavailable = () => Response.json({ error: "Share unavailable" }, { status: 404 });
const unauthorized = () => Response.json({ error: "Sign in required" }, { status: 401 });
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

async function jsonBody(request: Request) {
  // HTML forms cannot post JSON with this media type. Cross-origin fetches require CORS.
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  return request.json().catch(() => null);
}

export async function inspectChatShare(chatId: string) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return unauthorized();
  const chat = await prisma.chatHistory.findFirst({
    where: { id: chatId, userId }, select: { share: { select: { expiresAt: true } } },
  });
  if (!chat) return unavailable();
  const expiresAt = chat.share && chat.share.expiresAt.getTime() > Date.now() ? chat.share.expiresAt : null;
  return Response.json({ active: Boolean(expiresAt), expiresAt });
}

export async function changeChatShare(request: Request, chatId: string) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return unauthorized();
  const body = request.method === "DELETE" ? null : linkAction.safeParse(await jsonBody(request));
  if (body && !body.success) return Response.json({ error: "Invalid share action" }, { status: 400 });
  await reserveChatAccountId(userId);

  return prisma.$transaction(async tx => {
    // Recheck ownership and serialize concurrent creates/rotations on this chat.
    const owner = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "chatHistory" WHERE id = ${chatId} AND "userId" = ${userId} FOR NO KEY UPDATE
    `;
    if (!owner.length) return unavailable();
    if (!body) {
      await tx.chatShare.deleteMany({ where: { chatId } });
      return new Response(null, { status: 204 });
    }
    const existing = await tx.chatShare.findUnique({ where: { chatId }, select: { expiresAt: true } });
    if (body.data.action === "create" && existing && existing.expiresAt.getTime() > Date.now()) {
      return Response.json({ error: "A link is already active" }, { status: 409 });
    }
    const rows = await tx.chatMessage.findMany({
      where: { chatId, sender: { in: ["user", "parrot", "calvin"] } },
      select: { id: true, requestId: true, sender: true, content: true },
      orderBy: [{ timestamp: "asc" }, { id: "asc" }],
    });
    const messages = snapshotTranscript(rows);
    if (!messages.length) return Response.json({ error: "No shareable messages" }, { status: 422 });
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + shareLifetime);
    const snapshot = { snapshotId: randomUUID(), tokenHash: digest(token), expiresAt, messages };
    await tx.chatShare.upsert({ where: { chatId }, create: { chatId, ...snapshot }, update: snapshot });
    return Response.json({ token, expiresAt });
  });
}

export async function readSharedChat(request: Request) {
  const parsed = tokenRequest.safeParse(await jsonBody(request));
  if (!parsed.success) return unavailable();
  const share = await prisma.chatShare.findUnique({
    where: { tokenHash: digest(parsed.data.token), expiresAt: { gt: new Date() } },
    select: { messages: true },
  });
  return share ? Response.json({ messages: sharedMessagesSchema.parse(share.messages) }) : unavailable();
}

export async function continueSharedChat(request: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return unauthorized();
  const parsed = tokenRequest.safeParse(await jsonBody(request));
  if (!parsed.success) return unavailable();
  const tokenHash = digest(parsed.data.token);
  await reserveChatAccountId(userId);

  return prisma.$transaction(async tx => {
    await acquireChatCreationLocks(tx, userId, tokenHash);
    // Hold the live generation until the copy commits. Rotation, deletion and revocation
    // cannot interleave between validation and materializing the reader's transcript.
    const [share] = await tx.$queryRaw<{ chatId: string; snapshotId: string; messages: unknown }[]>`
      SELECT "chatId", "snapshotId", messages FROM "ChatShare"
      WHERE "tokenHash" = ${tokenHash} AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE
    `;
    if (!share) return unavailable();
    const existing = await tx.chatHistory.findUnique({
      where: { userId_sharedFromSnapshotId: { userId, sharedFromSnapshotId: share.snapshotId } },
      select: { id: true },
    });
    if (existing) return Response.json({ chatId: existing.id });

    const messages = sharedMessagesSchema.parse(share.messages);
    const chat = await tx.chatHistory.create({
      data: {
        userId,
        sharedFromChatId: share.chatId,
        sharedFromSnapshotId: share.snapshotId,
        conversationName: deterministicConversationTitle(messages.find(row => row.sender === "user")?.content ?? "Shared conversation"),
        category: "", issue_type: "", subcategory: "",
      },
      select: { id: true },
    });
    // Fresh IDs and timestamps preserve order without exposing the owner's activity times.
    const start = Date.now() - messages.length;
    await tx.chatMessage.createMany({
      data: messages.map((row, index) => ({
        ...row, chatId: chat.id, timestamp: new Date(start + index), analyticsExcluded: true, sharedContext: true,
      })),
    });
    await recordChatEvents(tx, chat.id, randomUUID(), "web", { kind: "authenticated", userId }, ["created"]);
    return Response.json({ chatId: chat.id });
  });
}
