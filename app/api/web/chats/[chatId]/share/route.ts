import { changeChatShare, inspectChatShare } from "@/lib/chat-sharing";

type Context = { params: Promise<{ chatId: string }> };

export async function GET(_request: Request, context: Context) {
  return inspectChatShare((await context.params).chatId);
}

export async function POST(request: Request, context: Context) {
  return changeChatShare(request, (await context.params).chatId);
}

export const DELETE = POST;
