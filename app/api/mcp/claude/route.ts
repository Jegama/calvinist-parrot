import { handleMcpPost } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const maxDuration = 240;

export function POST(request: Request) {
  return handleMcpPost(request, "guest-only");
}
