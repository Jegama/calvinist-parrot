import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { z } from "zod";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/mcp/route";
import { chatOperationId } from "@/lib/chat-analytics";
import { citedAnswer, fixtureQuestion, guestModelResponse } from "./fixtures/chat-channels";
import { connectMcpClient, mcpTestUrl } from "./fixtures/mcp-client";
import { receiveParrotAnswer } from "./fixtures/mcp-answer-recovery";

describe("bounded saved-answer recovery in a controlled MCP host", () => {
  afterEach(() => vi.useRealTimers());

  it("starts at two minutes, polls every 30 seconds and directs the user to history at four minutes", async () => {
    vi.useFakeTimers();
    const check = vi.fn(async () => ({ status: "pending" }));
    const result = receiveParrotAnswer(new Promise(() => {}), check, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(119_999);
    expect(check).not.toHaveBeenCalled();
    for (const [index, elapsed] of [1, 30_000, 30_000, 30_000].entries()) {
      await vi.advanceTimersByTimeAsync(elapsed);
      expect(check).toHaveBeenCalledTimes(index + 1);
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toMatchObject({ status: "expired", message: expect.stringContaining("saved conversation") });
    expect(check).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["unavailable", "completed"], ["pending", "completed"], ["pending", "failed"], ["pending", "stopped"],
  ])("continues from %s until the original turn becomes %s", async (initial, status) => {
    vi.useFakeTimers();
    const check = vi.fn().mockResolvedValueOnce({ status: initial }).mockResolvedValueOnce({ status });
    const normal = Promise.reject(new Error("Client timeout"));
    const result = receiveParrotAnswer(normal, check, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ status });
    expect(check).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts immediately after a transport timeout, bounds a stalled lookup, and honors session end or a late reply", async () => {
    vi.useFakeTimers();
    for (const stop of ["expiry", "session_ended", "normal"] as const) {
      const session = new AbortController();
      const normal = Promise.withResolvers<Record<string, unknown>>();
      const check = vi.fn<(signal: AbortSignal) => Promise<Record<string, unknown>>>(() => new Promise(() => {}));
      const result = receiveParrotAnswer(normal.promise, check, session.signal);
      if (stop === "expiry") normal.reject(new Error("Client timed out before receiving the response"));
      await vi.advanceTimersByTimeAsync(stop === "expiry" ? 0 : 120_000);
      expect(check).toHaveBeenCalledTimes(1);
      if (stop === "expiry") await vi.advanceTimersByTimeAsync(120_000);
      if (stop === "session_ended") session.abort();
      if (stop === "normal") normal.resolve({ answer: citedAnswer });
      expect(await result).toMatchObject(stop === "normal" ? { answer: citedAnswer } : {
        status: stop === "expiry" ? "expired" : "session_ended",
      });
      expect(check.mock.calls[0][0].aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
});

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
let db: PrismaClient;
const owner = randomUUID();
const otherOwner = randomUUID();
const model = vi.fn<typeof fetch>();
const quota = vi.fn();
const successfulToolResult = z.object({
  isError: z.literal(false).optional(), structuredContent: z.record(z.string(), z.unknown()),
});

vi.mock("@/lib/appwrite/server", () => ({ GUEST_ID_COOKIE: "guestId" }));
vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/mcp/limits", async original => ({
  ...await original<typeof import("@/lib/mcp/limits")>(), consumeMcpCallerLimit: (...args: unknown[]) => quota(...args),
}));
vi.mock("@/utils/langChainAgents/tools", () => ({ toolsArray: [] }));
vi.mock("@/utils/langChainAgents/mainAgent", () => ({
  getParrotWorkflow: async () => {
    const { createAgent } = await import("langchain");
    const { createParrotChatModel } = await import("@/utils/langChainAgents/chatModel");
    return createAgent({ model: createParrotChatModel({ ANTHROPIC_API_KEY: "fixture" }), tools: [] });
  },
}));
vi.mock("@/utils/memoryExtraction", () => ({ updateUserMemoriesFromConversation: vi.fn() }));
vi.mock("@/utils/generateConversationName", () => ({ generateConversationName: async () => "Test conversation" }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));

describe.skipIf(!databaseUrl)("saved MCP answer through Streamable HTTP and PostgreSQL", () => {
  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    const issuer = "https://appwrite.example/v1/oauth2/parrot";
    vi.stubEnv("APP_URL", new URL(mcpTestUrl).origin);
    vi.stubEnv("APPWRITE_PROJECT_ID", "parrot");
    vi.stubEnv("APPWRITE_ENDPOINT", "https://appwrite.example/v1");
    vi.stubEnv("MCP_APPWRITE_ISSUER", issuer);
    vi.stubEnv("MCP_APPWRITE_INTROSPECTION_KEY", "fixture");
    vi.stubEnv("MCP_SECRET", randomUUID());
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const href = url instanceof Request ? url.url : String(url);
      if (href === issuer + "/introspect") {
        const { token } = JSON.parse(String(init?.body));
        return Response.json({
          active: true, aud: [mcpTestUrl], iss: issuer, token_type: "Bearer", token_use: "access_token",
          scope: "chat.write", client_id: "fixture-client", exp: Math.floor(Date.now() / 1000) + 300, sub: token,
        });
      }
      expect(new URL(href).pathname).toBe("/v1/messages");
      return model(url, init);
    });
    model.mockImplementation(async () => guestModelResponse());
  });
  afterAll(async () => {
    const history = await db.chatHistory.findMany({ where: { userId: owner }, select: { id: true } });
    const ids = history.map(row => row.id);
    const events = await db.chatAnalyticsEvent.findMany({ where: { chatId: { in: ids } }, select: { operationId: true } });
    await db.providerCallAttempt.deleteMany({ where: { operationId: { in: events.map(row => row.operationId) } } });
    await db.chatAnalyticsEvent.deleteMany({ where: { chatId: { in: ids } } });
    await db.chatMessage.deleteMany({ where: { chatId: { in: ids } } });
    await db.chatHistory.deleteMany({ where: { id: { in: ids } } });
    await db.mcpAccountIdentity.deleteMany({ where: { userId: owner } });
    await db.$disconnect();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("delivers a normal follow-up and recovers the next one after its server response is lost", { timeout: 30_000 }, async () => {
    const lostId = randomUUID();
    let droppedResponse: { ok: boolean; body: string } | undefined;
    const client = await connectMcpClient(owner, undefined, "direct", async request => {
      const rpc = await request.clone().json();
      const response = await POST(request);
      if (rpc.params?.name === "ask_parrot" && rpc.params.arguments.requestId === lostId) {
        droppedResponse = { ok: response.ok, body: await response.text() };
        throw new TypeError("Simulated transport loss before SDK receipt");
      }
      return response;
    });
    const other = await connectMcpClient(otherOwner);
    const enteredModel = Promise.withResolvers<void>();
    const releaseModel = Promise.withResolvers<void>();
    try {
      const firstId = randomUUID();
      const first = await client.callTool({ name: "ask_parrot", arguments: { question: fixtureQuestion, requestId: firstId } });
      expect(first.structuredContent).toMatchObject({ requestId: firstId, answer: citedAnswer });
      const conversationRef = z.object({ conversationRef: z.string() }).parse(first.structuredContent).conversationRef;
      const lookup = (requestId: string) => ({ name: "get_parrot_answer", arguments: { requestId, conversationRef } });
      expect((await client.callTool({ name: "get_parrot_answer", arguments: { requestId: firstId } })).structuredContent)
        .toMatchObject({ status: "completed", answer: citedAnswer, conversationRef });
      const followup = { question: "How could I practice that?", conversationRef, requestId: randomUUID() };
      const second = await client.callTool({ name: "ask_parrot", arguments: followup });
      expect(second.structuredContent).toMatchObject({ conversationRef, requestId: followup.requestId, answer: citedAnswer });
      expect(String(model.mock.calls.at(-1)?.[1]?.body)).toContain(fixtureQuestion);

      model.mockImplementationOnce(async () => {
        enteredModel.resolve();
        await releaseModel.promise;
        return guestModelResponse();
      });
      const original = client.callTool({ name: "ask_parrot", arguments: {
        conversationRef, requestId: lostId, question: "How can I practice listening this week?",
      } });
      const recovered = receiveParrotAnswer(original.then(result => successfulToolResult.parse(result).structuredContent), async signal => {
        const result = await client.callTool(lookup(lostId), { signal });
        return successfulToolResult.parse(result).structuredContent;
      }, new AbortController().signal);
      await enteredModel.promise;
      expect((await client.callTool(lookup(lostId))).structuredContent).toMatchObject({ status: "pending" });
      releaseModel.resolve();
      expect(await recovered).toMatchObject({ status: "completed", conversationRef, requestId: lostId, answer: citedAnswer });

      expect(droppedResponse).toMatchObject({ ok: true, body: expect.stringContaining(citedAnswer) });
      const denied = await other.callTool(lookup(lostId));
      expect(denied.structuredContent).toMatchObject({ status: "unavailable" });
      expect(JSON.stringify(denied)).not.toContain(citedAnswer);
      expect(await db.chatMessage.count({ where: { chatId: conversationRef, sender: "user" } })).toBe(3);
      expect(await db.chatMessage.count({ where: { chatId: conversationRef, requestId: lostId, sender: "parrot" } })).toBe(1);
      const operationId = chatOperationId(conversationRef, lostId);
      expect(await db.providerCallAttempt.count({ where: { operationId } })).toBe(1);
      expect(model).toHaveBeenCalledTimes(3);
      expect(quota.mock.calls.filter(([, kind]) => kind === "account_chat")).toHaveLength(3);
    } finally {
      releaseModel.resolve();
      await client.close();
      await other.close();
    }
  });

  it.each(["legacy", "2026-07-28"] as const)("recovers the recorded outcome after a %s SDK cancellation", { timeout: 15_000 }, async version => {
    const client = await connectMcpClient(owner, { versionNegotiation: { mode: version === "legacy" ? "legacy" : { pin: version } } });
    const enteredModel = Promise.withResolvers<void>();
    const releaseModel = Promise.withResolvers<void>();
    try {
      const first = await client.callTool({ name: "ask_parrot", arguments: { requestId: randomUUID(), question: fixtureQuestion } });
      const { conversationRef } = z.object({ conversationRef: z.string() }).parse(first.structuredContent);
      model.mockImplementationOnce(async () => {
        enteredModel.resolve();
        await releaseModel.promise;
        return guestModelResponse();
      });
      const requestId = randomUUID();
      const cancel = new AbortController();
      const original = client.callTool({ name: "ask_parrot", arguments: {
        conversationRef, requestId, question: "How do I listen?",
      } }, { signal: cancel.signal });
      const cancelled = expect(original).rejects.toThrow();
      await enteredModel.promise;
      const calls = model.mock.calls.length;
      cancel.abort();
      await cancelled;
      releaseModel.resolve();
      const terminal = await vi.waitFor(async () => {
        const read = await client.callTool({ name: "get_parrot_answer", arguments: { conversationRef, requestId } });
        // Stateless legacy cancellation can lose the race with completion.
        const { status } = z.object({ status: z.enum(["completed", "stopped"]) }).parse(read.structuredContent);
        if (version !== "legacy") expect(status).toBe("stopped");
        return status;
      });
      expect(await db.chatMessage.count({ where: { chatId: conversationRef, requestId, sender: "parrot" } })).toBe(terminal === "completed" ? 1 : 0);
      expect(model).toHaveBeenCalledTimes(calls);
    } finally {
      releaseModel.resolve();
      await client.close();
    }
  });

  it("reports terminal states and omits website turns even with a matching owner and MCP-shaped reference", async () => {
    const requestId = randomUUID();
    const ids = [true, false].map(() => `mcp1_${randomBytes(32).toString("base64url")}`);
    for (const [index, chatId] of ids.entries()) {
      await db.chatHistory.create({ data: {
        id: chatId, userId: owner, startedViaMcp: index === 0, conversationName: "Fixture",
        category: "", issue_type: "", subcategory: "",
        messages: { create: [
          { requestId, sender: "user", content: fixtureQuestion },
          { requestId, sender: "system_stopped", content: "Stopped" },
        ] },
      } });
    }
    const client = await connectMcpClient(owner);
    const calls = model.mock.calls.length;
    try {
      const lookup = async (conversationRef: string) => (await client.callTool({
        name: "get_parrot_answer", arguments: { requestId, conversationRef },
      })).structuredContent;
      expect(await lookup(ids[0])).toMatchObject({ status: "stopped" });
      await db.chatMessage.updateMany({ where: { chatId: ids[0], sender: "system_stopped" }, data: { sender: "system_error" } });
      expect(await lookup(ids[0])).toMatchObject({ status: "failed" });
      expect(await lookup(ids[1])).toMatchObject({ status: "unavailable" });
      expect(model).toHaveBeenCalledTimes(calls);
    } finally {
      await client.close();
    }
  });
});
