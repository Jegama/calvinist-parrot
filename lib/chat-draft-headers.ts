import { createHash } from "node:crypto";
import type { ChatActor } from "@/lib/guest";

// Separate anonymous drafts when the HttpOnly guest cookie changes. The hash
// can detect a change of session but never grants access.
export function chatDraftHeaders(actor: ChatActor) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (actor.kind === "guest") {
    headers.set("x-parrot-guest-scope", createHash("sha256").update("draft:" + actor.guestId).digest("hex"));
  }
  return headers;
}
