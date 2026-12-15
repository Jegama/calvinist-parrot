// api/user-chats/route.ts

import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { chatDraftHeaders, checkChatDraftScope } from '@/lib/chat-draft-headers';
import { getChatActorId, resolveChatActor } from '@/lib/guest';
import { z } from 'zod';
import { browserGuestCannotAccess, browserGuestChatFilter, mcpReadOnlyMessage } from '@/lib/mcp/ownership';

const renameSchema = z.object({
  chatId: z.string().trim().min(1),
  conversationName: z.string().trim().min(1).max(120),
});

// Older clients omit the version. New clients send the UTC timestamp of
// the displayed row, with no precision beyond PostgreSQL's milliseconds.
const chatVersion = z.union([z.iso.datetime({ precision: 0 }), z.iso.datetime({ precision: 3 })])
  .transform(value => new Date(value)).nullable();

async function writeConflict(id: string, userId: string, version: Date | null) {
  if (version) {
    const current = await prisma.chatHistory.findUnique({ where: { id }, select: { userId: true } });
    if (!current || current.userId === userId) {
      return NextResponse.json({ error: 'Conversation changed. Refresh history.' }, { status: 409 });
    }
  }
  return NextResponse.json({ error: 'Chat session changed' }, { status: 412 });
}

export async function GET(request: Request) {
  const actor = await resolveChatActor();
  const mismatch = await checkChatDraftScope(request, actor);
  if (mismatch) return mismatch;
  const authenticatedUserId = getChatActorId(actor);

  const chats = await prisma.chatHistory.findMany({
    where: { userId: authenticatedUserId, ...browserGuestChatFilter(actor) },
    select: { id: true, conversationName: true, modifiedAt: true, startedViaMcp: true },
    orderBy: { modifiedAt: 'desc' },
  });

  return NextResponse.json({ chats }, { headers: chatDraftHeaders(actor) });
}

export async function PATCH(request: Request) {
  const parsed = renameSchema.safeParse(await request.json().catch(() => null));
  const version = chatVersion.safeParse(request.headers.get('x-parrot-chat-version'));
  if (!parsed.success || !version.success) {
    return NextResponse.json({ error: 'Invalid rename request' }, { status: 400 });
  }

  const actor = await resolveChatActor();
  const mismatch = await checkChatDraftScope(request, actor);
  if (mismatch) return mismatch;
  const effectiveUserId = getChatActorId(actor);
  if (browserGuestCannotAccess(actor, parsed.data.chatId)) {
    return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
  }
  const existing = await prisma.chatHistory.findUnique({
    where: { id: parsed.data.chatId },
    select: { userId: true, startedViaMcp: true },
  });

  if (!existing) {
    return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
  }
  if (existing.userId !== effectiveUserId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (existing.startedViaMcp) {
    return NextResponse.json({ error: mcpReadOnlyMessage }, { status: 403 });
  }

  const chat = await prisma.chatHistory.update({
    where: { id: parsed.data.chatId, userId: effectiveUserId, ...(version.data && { modifiedAt: version.data }) },
    data: {
      conversationName: parsed.data.conversationName,
      // Two requests can reach the server in one clock tick. A successful
      // rename must consume its version even if the server clock moved back.
      ...(version.data && { modifiedAt: new Date(Math.max(Date.now(), version.data.getTime() + 1)) }),
    },
    select: { id: true, conversationName: true, modifiedAt: true },
  }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return null;
    throw error;
  });
  if (!chat) return writeConflict(parsed.data.chatId, effectiveUserId, version.data);

  return NextResponse.json({ chat });
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const chatId = searchParams.get('chatId');
  const actor = await resolveChatActor();
  const effectiveUserId = getChatActorId(actor);

  if (!chatId) {
    return NextResponse.json({ error: 'Missing chatId' }, { status: 400 });
  }
  const version = chatVersion.safeParse(request.headers.get('x-parrot-chat-version'));
  if (!version.success) {
    return NextResponse.json({ error: 'Invalid chat version' }, { status: 400 });
  }

  const mismatch = await checkChatDraftScope(request, actor);
  if (mismatch) return mismatch;
  if (browserGuestCannotAccess(actor, chatId)) {
    return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
  }

  try {
    // Verify chat ownership
    const chat = await prisma.chatHistory.findUnique({ where: { id: chatId } });
    if (!chat) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
    }
    if (chat.userId !== effectiveUserId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // If the final version check loses a race, the transaction also rolls
    // back the message deletion.
    const observed = { userId: effectiveUserId, ...(version.data && { modifiedAt: version.data }) };
    await prisma.$transaction([
      prisma.chatMessage.deleteMany({ where: { chatId, chat: observed } }),
      prisma.chatHistory.delete({ where: { id: chatId, ...observed } }),
    ]);

    return NextResponse.json({ success: true, chatId });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return writeConflict(chatId, effectiveUserId, version.data);
    }
    console.error('Failed to delete chat', { chatId, effectiveUserId, error });
    return NextResponse.json({ error: 'Server error deleting chat' }, { status: 500 });
  }
}
