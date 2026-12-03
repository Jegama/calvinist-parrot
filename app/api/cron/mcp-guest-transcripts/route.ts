import { deleteExpiredGuestChats, MCP_GUEST_CLEANUP_BATCH_SIZE } from "@/lib/mcp/retention";
import prisma from "@/lib/prisma";

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let deleted = 0;
  const deadline = Date.now() + 45_000;
  for (let batch = 0; batch < 40 && Date.now() < deadline; batch++) {
    const count = await deleteExpiredGuestChats(prisma);
    deleted += count;
    if (count < MCP_GUEST_CLEANUP_BATCH_SIZE) break;
  }
  return Response.json({ deleted });
}
