import { createHash } from "node:crypto";
import type { ChatActor } from "@/lib/guest";
import { accountDraftScope } from "@/lib/question-draft";

// Separate anonymous drafts when the HttpOnly guest cookie changes. The hash
// can detect a change of session but never grants access.
export function chatDraftHeaders(actor: ChatActor) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (actor.kind === "guest") {
    headers.set("x-parrot-guest-scope", createHash("sha256").update("draft:" + actor.guestId).digest("hex"));
  }
  return headers;
}

// Older clients omit the precondition. For web editors that supplied it,
// reject changed ownership before saving even if login transferred the chat.
export async function checkChatDraftScope(request: Request, actor: ChatActor) {
  const supplied = request.headers.get("x-parrot-draft-scope");
  if (supplied === null) return;
  const current = actor.kind === "guest"
    ? chatDraftHeaders(actor).get("x-parrot-guest-scope")
    : await accountDraftScope(actor.userId);
  if (supplied !== current) return Response.json({ error: "Chat session changed" }, { status: 412 });
}
