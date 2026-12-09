import { isIP } from "node:net";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";

import {
  findChurchesInputSchema, findChurchesResultSchema, getChurchInputSchema, getChurchResultSchema,
} from "@/lib/api/contracts/church";
import { findChurches, retrievePublicChurch } from "@/lib/api/handlers/church";
import { authenticateMcpRequest, getMcpResourceUrl, MCP_CHAT_SCOPE, requireMcpAccount } from "@/lib/mcp/auth";
import { askParrot, askParrotInput, getParrotAnswer, getParrotAnswerInput, MCP_CHAT_TIMEOUT_MS, McpChatError } from "@/lib/mcp/chat";
import { consumeMcpCallerLimit, mcpChatAccess, mcpGuestChatAccess, McpLimitError } from "@/lib/mcp/limits";
import { MCP_GUEST_RETRY_HOURS } from "@/lib/mcp/retention";
import { version } from "@/package.json";

type Access = "mixed" | "guest-only";

const guestQuestion = askParrotInput.pick({ question: true, requestId: true, denomination: true }).extend({
  denomination: askParrotInput.shape.denomination.describe("Optional tradition specified for this question."),
});

function callerKey(request: Request, userId: string | null) {
  if (userId) return `account:${userId}`;
  // Vercel overwrites this header at ingress. On other hosts share one guest
  // bucket until an equivalent trusted ingress can supply network identity.
  const ip = process.env.VERCEL === "1" && request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  return ip && isIP(ip) ? `network:${ip}` : "network:shared";
}

function toolError(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

async function toolResult(action: () => Promise<Record<string, unknown> | null>, failureMessage?: string) {
  try {
    const result = await action();
    if (result === null) return toolError("Church not found.");
    return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }] };
  } catch (error) {
    if (error instanceof McpChatError || error instanceof McpLimitError) return toolError(error.message);
    return toolError(failureMessage ?? "The Parrot service is temporarily unavailable. Retry with the same operation identifiers.");
  }
}

// ChatGPT's mixed-auth tool flow consumes a challenge in the tool result.
// This presentation hint never supplies an identity or grants access.
function usesAppChallenge(meta: unknown) {
  return typeof meta === "object" && meta !== null && ("openai/locale" in meta || "openai/userAgent" in meta);
}

function signInForSavedConversation() {
  const challenge = requireMcpAccount().headers.get("WWW-Authenticate");
  if (!challenge) return toolError("Private chat authorization is unavailable.");
  const message = "Sign in to access a saved conversation.";
  return {
    ...toolError(message),
    _meta: { "mcp/www_authenticate": [challenge + `, error="invalid_token", error_description="${message}"`] },
  };
}

function createServer(request: Request, userId: string | null, access: Access) {
  const server = new McpServer({ name: "calvinist-parrot", version });
  const key = callerKey(request, userId);
  const directoryAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  server.registerTool("find_churches", {
    title: "Find evaluated churches",
    description: "Browse a page of saved, evaluated churches. Filter by city, state, denomination or evaluation status.",
    inputSchema: findChurchesInputSchema, outputSchema: findChurchesResultSchema, annotations: directoryAnnotations,
    _meta: { securitySchemes: [{ type: "noauth" }] },
  }, (args) => toolResult(async () => {
    await consumeMcpCallerLimit(key, "directory");
    return findChurches(args);
  }));
  server.registerTool("get_church", {
    title: "Read a saved church evaluation",
    description: "Read a saved church, its latest evaluation and supporting links. Reuse the operation UUID on retry.",
    inputSchema: getChurchInputSchema, outputSchema: getChurchResultSchema, annotations: directoryAnnotations,
    _meta: { securitySchemes: [{ type: "noauth" }] },
  }, (args) => toolResult(async () => {
    await consumeMcpCallerLimit(key, "directory");
    const record = await retrievePublicChurch(args.id, "mcp", args.operationId);
    if (record.status === 404) return null;
    if (!record.ok) throw new Error("Church retrieval failed");
    return getChurchResultSchema.parse(await record.json());
  }));
  const chatTool = {
    title: "Ask Parrot a theology question",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  };
  const guestDescription = `Send one focused Bible or theology question and receive an answer with citations. Each guest question is independent. Parrot stores the guest turn for retries within ${MCP_GUEST_RETRY_HOURS} hours of the original request, then schedules it for deletion. Use a fresh random request UUID per question and reuse it only for a retry.`;
  function runChat(args: Parameters<typeof askParrot>[0], toolSignal: AbortSignal) {
    return toolResult(async () => {
      if (userId) await consumeMcpCallerLimit(key, "account_chat");
      const signal = AbortSignal.any([request.signal, toolSignal, AbortSignal.timeout(MCP_CHAT_TIMEOUT_MS)]);
      return askParrot(args, { userId, callerKey: key, signal, guestOnly: access === "guest-only" });
    }, userId ? "The Parrot service is temporarily unavailable. Check the original turn with get_parrot_answer." : undefined);
  }
  if (access === "guest-only") {
    server.registerTool("ask_parrot", {
      ...chatTool,
      description: `${guestDescription} Send a new focused question for a follow-up. Include only the question and any tradition the user specifies. ${mcpGuestChatAccess}`,
      inputSchema: guestQuestion,
      _meta: { securitySchemes: [{ type: "noauth" }] },
    }, (args, ctx) => runChat(args, ctx.mcpReq.signal));
    return server;
  }
  server.registerTool("get_parrot_answer", {
    title: "Check the last Parrot answer",
    description: "Read a signed-in turn by its original requestId. Include the conversationRef originally sent to ask_parrot for a follow-up. Omit it for a first question. Deliver the completed answer and citations. During timeout recovery, check every 30 seconds while pending or unavailable for up to two additional minutes. An early check can precede the first save. Stop when the answer arrives, the turn fails or stops, or the session ends. On expiry, say the answer could not be retrieved and point to the saved conversation in Parrot history. Hosts without timers can offer “check the last Parrot answer”.",
    inputSchema: getParrotAnswerInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { securitySchemes: [{ type: "oauth2", scopes: [MCP_CHAT_SCOPE] }] },
    scopeChallenge: ({ request: rpc }) => {
      if (!userId && !usesAppChallenge(rpc.params?._meta)) return { scopes: [MCP_CHAT_SCOPE] };
    },
  }, (args) => userId ? toolResult(() => getParrotAnswer(args, userId)) : signInForSavedConversation());
  server.registerTool("ask_parrot", {
    ...chatTool,
    description: `${guestDescription} ${mcpChatAccess} Signed-in questions appear in Parrot account history and return a reference for follow-ups. The website transcript is read-only. MCP uses the current thread without recalling or building an account profile. Keep the requestId and any input conversationRef before sending. If a signed-in answer has not arrived after two minutes or the call times out sooner, immediately use get_parrot_answer with those identifiers. Never resubmit a question to check its status.`,
    inputSchema: askParrotInput,
    _meta: { securitySchemes: [{ type: "noauth" }, { type: "oauth2", scopes: [MCP_CHAT_SCOPE] }] },
    scopeChallenge: ({ request: rpc }) => {
      if (userId || usesAppChallenge(rpc.params?._meta)) return;
      const input = askParrotInput.safeParse(rpc.params?.arguments);
      if (input.success && (input.data.saveConversation || input.data.conversationRef)) return { scopes: [MCP_CHAT_SCOPE] };
    },
  }, (args, ctx) => {
    if (!userId && (args.saveConversation || args.conversationRef)) {
      return signInForSavedConversation();
    }
    return runChat(args, ctx.mcpReq.signal);
  });
  return server;
}

export async function handleMcpPost(request: Request, access: Access) {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== getMcpResourceUrl()?.origin) {
    return new Response(null, { status: 403 });
  }
  const identity = access === "guest-only" ? { userId: null } : await authenticateMcpRequest(request);
  if (identity instanceof Response) return identity;
  const handler = createMcpHandler(() => createServer(request, identity.userId, access), {
    legacy: "stateless", maxRequestBodySize: 128 * 1024, maxSubscriptions: 0,
  });
  const response = await handler.fetch(request);
  if (access === "mixed" && !identity.userId && response.status === 403 && response.headers.has("www-authenticate")) return requireMcpAccount();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
