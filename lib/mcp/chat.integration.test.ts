import { randomBytes, randomUUID } from "node:crypto";
import { config } from "dotenv";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { askParrot, askParrotInput } from "./chat";
import * as chatCommands from "@/lib/api/handlers/chat";
import { chatOperationId } from "@/lib/chat-analytics";
import { getChatResponseSchema } from "@/lib/api/contracts/chat";
import { consumeMcpCallerLimit, McpLimitError } from "./limits";
import { getGuestId } from "@/lib/guest";
import { after } from "next/server";
import { updateUserMemoriesFromConversation } from "@/utils/memoryExtraction";
import { transferGuestChatsToUser } from "@/lib/chat-transfer";
import { GET as listChats, DELETE as deleteChat, PATCH as renameChat } from "@/app/api/user-chats/route";
import { POST as branchChat } from "@/app/api/parrot-chat/branch/route";
import { POST as legacyChat } from "@/app/api/parrot-chat/route";
import { GET as publicTranscript } from "@/app/api/v1/chats/[chatId]/route";
import { GET as websiteTranscript } from "@/app/api/web/chats/[chatId]/route";
import { POST as publicFollowup } from "@/app/api/v1/chats/[chatId]/messages/route";
import { POST as websiteFollowup } from "@/app/api/web/chats/[chatId]/messages/route";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
let db: PrismaClient;
const alice = randomUUID();
const bob = randomUUID();
const requestIds: string[] = [];
const question = "What does it mean to show patience?";
const answer = "Be quick to listen (James 1:19).";
const citation = "[Commentary on James](https://example.org/commentary)";
let browserUser: string | null = null;
let cookie: string | undefined;
const flow = vi.hoisted(() => ({
  title: vi.fn(async () => "Test conversation"), beforeAnswer: vi.fn(async () => {}),
  histories: [] as string[][], prompts: [] as string[], owners: [] as (string | undefined)[],
}));
vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUserId: () => browserUser }));
vi.mock("./limits", async original => ({
  ...await original<typeof import("./limits")>(),
  consumeMcpCallerLimit: vi.fn(async () => {}),
}));
vi.mock("@/lib/appwrite/server", () => ({ GUEST_ID_COOKIE: "guestId" }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: () => cookie ? { value: cookie } : undefined,
  set: (_name: string, value: string) => { cookie = value; },
}) }));
vi.mock("@/utils/langChainAgents/tools", () => ({ toolsArray: [] }));
vi.mock("@/utils/langChainAgents/mainAgent", () => {
  const workflow = {
    async *stream(input: { messages: { content: string }[] }, options: { configurable: { userId?: string } }) {
      flow.prompts.push(input.messages[0].content);
      flow.owners.push(options.configurable.userId);
      flow.histories.push(input.messages.slice(1).map(row => row.content));
      await flow.beforeAnswer();
      yield ["updates", { tools: { messages: [{ name: "ccelRetrieval", content: JSON.stringify({ consultedSourcesMarkdown: citation }) }] } }];
      yield ["messages", [{ contentBlocks: [{ text: answer }] }, { langgraph_node: "model" }]];
    },
  };
  return { getParrotWorkflow: async () => workflow, getMcpGuestWorkflow: () => workflow };
});
vi.mock("@/utils/generateConversationName", () => ({ generateConversationName: flow.title }));
vi.mock("@/utils/memoryExtraction", () => ({ updateUserMemoriesFromConversation: vi.fn() }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));

function newTurn() {
  const requestId = randomUUID();
  requestIds.push(requestId);
  return { question, requestId };
}
function caller(userId: string | null, callerKey = "fixture") {
  return { userId, callerKey, signal: new AbortController().signal };
}

describe("MCP chat input", () => {
  it("rejects identity overrides and requires UUIDv4 retry keys", () => {
    expect(askParrotInput.safeParse({ question, requestId: "1" }).success).toBe(false);
    expect(askParrotInput.safeParse({ question, requestId: randomUUID(), userId: alice }).success).toBe(false);
  });
});

describe.skipIf(!databaseUrl)("MCP chat adapter through the streamed chat service", () => {
  beforeAll(() => {
    vi.stubEnv("MCP_SECRET", "a local integration fixture secret of at least 32 bytes");
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  });
  afterAll(async () => {
    const chats = await db.chatHistory.findMany({ where: { creationRequestId: { in: requestIds } }, select: { id: true } });
    const ids = chats.map(row => row.id);
    await db.chatAnalyticsEvent.deleteMany({ where: { chatId: { in: ids } } });
    await db.chatMessage.deleteMany({ where: { chatId: { in: ids } } });
    await db.chatHistory.deleteMany({ where: { id: { in: ids } } });
    await db.mcpAccountIdentity.deleteMany({ where: { userId: { in: [alice, bob] } } });
    await db.$disconnect();
    vi.unstubAllEnvs();
  });

  it("uses only the supplied tradition on MCP, while website-only turns can recall and update the profile", async () => {
    const privateMarker = "fixture ministry group";
    const profile = await db.userProfile.create({
      data: { appwriteUserId: alice, displayName: "Test reader", ministryContext: [privateMarker], denomination: "lutheran" },
    });
    const profileRead = vi.spyOn(db.userProfile, "findUnique");
    try {
      vi.mocked(after).mockClear();
      for (const userId of [alice, null]) {
        await askParrot({ ...newTurn(), denomination: "presbyterian" }, caller(userId));
        expect(flow.prompts.at(-1)).toContain("Presbyterian");
        expect(flow.prompts.at(-1)).not.toContain(privateMarker);
        expect(flow.prompts.at(-1)).not.toContain("userMemoryRecall");
        expect(flow.owners.at(-1)).toBeUndefined();
      }
      // Only the signed-in MCP turn schedules a title. Neither turn extracts memories.
      expect(after).toHaveBeenCalledTimes(1);
      const titleJob = vi.mocked(after).mock.lastCall?.[0];
      if (typeof titleJob === "function") await titleJob();
      expect(updateUserMemoriesFromConversation).not.toHaveBeenCalled();
      expect(profileRead).not.toHaveBeenCalled();

      browserUser = alice;
      const { requestId } = newTurn();
      const request = new Request("http://localhost/api/web/chats");
      const created = await chatCommands.executeChatCommand(request, { initialQuestion: question, requestId }, "web");
      const { chatId } = await created.json();
      const response = await chatCommands.executeChatCommand(request, { chatId, message: question, requestId }, "web");
      expect(response.status).toBe(200);
      await response.text();
      expect(profileRead).toHaveBeenCalled();
      expect(flow.prompts.at(-1)).toContain(privateMarker);
      expect(flow.prompts.at(-1)).toContain("userMemoryRecall");
      expect(flow.owners.at(-1)).toBe(alice);
      const work = vi.mocked(after).mock.lastCall?.[0];
      expect(typeof work).toBe("function");
      if (typeof work === "function") await work();
      expect(updateUserMemoriesFromConversation).toHaveBeenCalledWith(alice,
        expect.arrayContaining([expect.objectContaining({ sender: "user", content: question })]), expect.anything());
    } finally {
      browserUser = null;
      profileRead.mockRestore();
      await db.userProfile.delete({ where: { id: profile.id } });
    }
  });

  it("replays a guest answer but skips new model calls when the provider would log raw payloads", async () => {
    const first = newTurn();
    const guest = caller(null);
    const result = await askParrot(first, guest);
    const attempts = flow.histories.length;
    const priorProvider = process.env.PARROT_AGENT_PROVIDER;
    const priorLogging = process.env.OPENAI_LOG;
    try {
      process.env.PARROT_AGENT_PROVIDER = "openai";
      process.env.OPENAI_LOG = "debug";
      expect(await askParrot(first, guest)).toEqual(result);
      await expect(askParrot(newTurn(), guest)).rejects.toThrow("verbose model logging");
      expect(flow.histories).toHaveLength(attempts);
    } finally {
      if (priorProvider === undefined) delete process.env.PARROT_AGENT_PROVIDER;
      else process.env.PARROT_AGENT_PROVIDER = priorProvider;
      if (priorLogging === undefined) delete process.env.OPENAI_LOG;
      else process.env.OPENAI_LOG = priorLogging;
    }
  });

  it("preserves citations and account context on follow-up and rejects another owner's reference", async () => {
    const first = newTurn();
    const initial = await askParrot({ ...first, saveConversation: true }, caller(alice));
    expect(initial).toEqual({ answer, sources: [`### CCEL Sources\n\n${citation}`], conversationRef: expect.stringMatching(/^mcp1_/), requestId: first.requestId });
    await expect(askParrot({ ...newTurn(), conversationRef: initial.conversationRef }, caller(bob))).rejects.toThrow("Conversation unavailable");
    await expect(askParrot({ ...newTurn(), conversationRef: initial.conversationRef }, caller(null))).rejects.toThrow("Authorize");
    const followup = { ...newTurn(), question: "How can I practice that?", conversationRef: initial.conversationRef };
    const second = await askParrot(followup, caller(alice));
    expect(flow.histories.at(-1)).toEqual([question, answer, followup.question]);
    expect(second.conversationRef).toBe(initial.conversationRef);
    const attemptCount = flow.histories.length;
    expect(await askParrot(first, caller(alice))).toEqual(initial);
    expect(await askParrot(followup, caller(alice))).toEqual(second);
    await expect(askParrot({ ...followup, question: "Something else" }, caller(alice))).rejects.toThrow("different question");
    expect(flow.histories).toHaveLength(attemptCount);
  });

  it("isolates guest turns by caller and random request, with no saved continuation", async () => {
    const first = newTurn();
    const count = flow.histories.length;
    const a = await askParrot(first, caller(null, "caller-a"));
    expect(a.conversationRef).toBeUndefined();
    expect(await askParrot(first, caller(null, "caller-a"))).toEqual(a);
    await askParrot({ ...first, question: "A different guest question" }, caller(null, "caller-b"));
    await askParrot(newTurn(), caller(null, "caller-a"));
    expect(flow.histories.slice(count)).toEqual([[question], ["A different guest question"], [question]]);
    await expect(askParrot({ ...newTurn(), saveConversation: true }, caller(null))).rejects.toThrow("Authorize");
  });

  it("separates UUID account ownership from browser guest resolution, listing, transcript and transfer", async () => {
    const turn = newTurn();
    const saved = await askParrot(turn, caller(alice));
    const chatId = saved.conversationRef!;
    const params = { params: Promise.resolve({ chatId }) };
    const request = new Request("http://localhost/api/user-chats");
    try {
      cookie = alice;
      expect(await getGuestId()).toBeNull();
      expect((await (await listChats(request)).json()).chats).toEqual([]);
      cookie = alice;
      expect((await publicTranscript(request, params)).status).toBe(404);
      await transferGuestChatsToUser(alice, bob);
      expect((await db.chatHistory.findUniqueOrThrow({ where: { id: chatId } })).userId).toBe(alice);
      browserUser = alice;
      expect((await (await listChats(request)).json()).chats).toContainEqual(expect.objectContaining({ id: chatId, startedViaMcp: true }));
      const transcript = await websiteTranscript(request, params);
      expect(transcript.headers.get("X-Parrot-Chat-Origin")).toBe("mcp");
      const { messages } = getChatResponseSchema.parse(await transcript.json());
      expect(messages).toEqual(expect.arrayContaining([
        expect.objectContaining({ sender: "user", content: question, requestId: turn.requestId }),
        expect.objectContaining({ sender: "parrot", content: saved.answer, requestId: turn.requestId }),
        expect.objectContaining({ sender: "tool_summary", content: saved.sources![0], requestId: turn.requestId }),
      ]));
      const post = (body: object) => new Request("http://localhost", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const newMessage = { message: "A website follow-up", requestId: randomUUID() };
      const attempts = flow.histories.length;
      expect((await websiteFollowup(post(newMessage), params)).status).toBe(403);
      expect((await websiteFollowup(post({ message: question, requestId: turn.requestId, retry: true }), params)).status).toBe(403);
      expect((await legacyChat(post({ chatId, ...newMessage }))).status).toBe(403);
      expect((await legacyChat(post({ chatId, requestId: turn.requestId, stop: true }))).status).toBe(403);
      expect((await branchChat(post({ sourceChatId: chatId, sourceMessageId: messages[0].id, editedText: "Edited question" }))).status).toBe(403);
      expect((await renameChat(post({ chatId, conversationName: "Edited title" }))).status).toBe(403);
      expect(flow.histories).toHaveLength(attempts);
      expect((await (await websiteTranscript(request, params)).json()).messages).toEqual(messages);

      const deleteRequest = new Request(`http://localhost/api/user-chats?chatId=${chatId}`, { method: "DELETE" });
      browserUser = bob;
      expect((await deleteChat(deleteRequest)).status).toBe(403);
      browserUser = alice;
      expect((await deleteChat(deleteRequest)).status).toBe(200);
      expect((await websiteTranscript(request, params)).status).toBe(404);
      await db.chatAnalyticsEvent.deleteMany({ where: { chatId } });
      browserUser = null;
      cookie = randomUUID();
      expect(await getGuestId()).toBe(cookie);
    } finally {
      browserUser = null;
      cookie = undefined;
    }
  });

  it("replays a website creation with an MCP-shaped client ID and rejects an MCP replay", async () => {
    const chatId = `mcp1_${randomBytes(32).toString("base64url")}`;
    const command = { initialQuestion: question, clientChatId: chatId, requestId: newTurn().requestId };
    const request = new Request("http://localhost");
    browserUser = alice;
    try {
      const first = await chatCommands.executeChatCommand(request, command, "web");
      expect(first.status).toBe(200);
      const retry = await chatCommands.executeChatCommand(request, command, "web");
      expect(await retry.json()).toEqual(await first.json());
      const mcpReplay = await chatCommands.executeChatCommand(request, command, "mcp", { kind: "authenticated", userId: alice });
      expect(mcpReplay.status).toBe(409);
      expect((await db.chatHistory.findUniqueOrThrow({ where: { id: chatId } })).startedViaMcp).toBe(false);
    } finally {
      browserUser = null;
    }
  });

  it("recognizes existing MCP creation events without misclassifying a website's client-assigned ID", async () => {
    const requestId = newTurn().requestId;
    const chatId = `mcp1_${randomBytes(32).toString("base64url")}`;
    await db.chatHistory.create({ data: {
      id: chatId, creationRequestId: requestId, userId: alice, conversationName: "Historical client-supplied ID",
      category: "", issue_type: "", subcategory: "",
    } });
    const params = { params: Promise.resolve({ chatId }) };
    const req = new Request("http://localhost");
    browserUser = alice;
    try {
      const creationEvent = { chatId, kind: "created", channel: "mcp", actorKind: "account", accountId: alice };
      await db.chatAnalyticsEvent.create({ data: { ...creationEvent, operationId: chatOperationId(chatId, randomUUID()) } });
      expect((await websiteTranscript(req, params)).headers.get("X-Parrot-Chat-Origin")).toBe("other");
      await expect(askParrot({ ...newTurn(), conversationRef: chatId }, caller(alice))).rejects.toThrow("Conversation unavailable");

      // A pre-upgrade writer records the original MCP creation in the same transaction.
      await db.chatAnalyticsEvent.create({ data: { ...creationEvent, operationId: chatOperationId(chatId, requestId) } });
      expect((await websiteTranscript(req, params)).headers.get("X-Parrot-Chat-Origin")).toBe("mcp");
    } finally {
      browserUser = null;
    }
  });

  it("reserves the first MCP question before another authorized follow-up can run", async () => {
    const visible = Promise.withResolvers<string>();
    const resume = Promise.withResolvers<void>();
    const execute = chatCommands.executeChatCommand;
    const create = vi.spyOn(chatCommands, "executeChatCommand").mockImplementationOnce(async (...args) => {
      const response = await execute(...args);
      visible.resolve((await response.clone().json()).chatId);
      await resume.promise;
      return response;
    });
    const first = askParrot(newTurn(), caller(alice));
    try {
      const conversationRef = await visible.promise;
      await expect(askParrot({ ...newTurn(), conversationRef }, caller(alice))).rejects.toThrow("Another turn is running");
    } finally {
      resume.resolve();
      await first;
      create.mockRestore();
    }
  });

  it("serializes concurrent redelivery and replays the persisted result", async () => {
    const turn = newTurn();
    let started!: () => void;
    let finish!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    const wait = new Promise<void>(resolve => { finish = resolve; });
    flow.beforeAnswer.mockImplementationOnce(async () => { started(); await wait; });
    const first = askParrot(turn, caller(alice));
    try {
      await running;
      await expect(askParrot(turn, caller(alice))).rejects.toThrow("Another turn is running");
    } finally {
      finish();
    }
    const result = await first;
    expect(await askParrot(turn, caller(alice))).toEqual(result);
  });

  it.each([
    ["website", websiteFollowup],
    ["v1", publicFollowup],
  ] as const)("blocks %s turns while an authorized MCP follow-up is pending and after it completes", async (_channel, post) => {
    const saved = await askParrot(newTurn(), caller(alice));
    const chatId = saved.conversationRef!;
    const turn = { ...newTurn(), question: "First follow-up", conversationRef: chatId };
    const send = () => post(new Request("http://localhost/messages", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: randomUUID(), message: "Another follow-up" }),
    }), { params: Promise.resolve({ chatId }) });
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    flow.beforeAnswer.mockImplementationOnce(() => { started.resolve(); return finish.promise; });
    browserUser = alice;
    const pending = askParrot(turn, caller(alice));
    try {
      await started.promise;
      expect((await send()).status).toBe(403);
      finish.resolve();
      expect((await pending).answer).toBe(answer);
      expect((await send()).status).toBe(403);
      expect(flow.histories.at(-1)).toEqual([question, answer, turn.question]);
    } finally {
      finish.resolve();
      await pending;
      browserUser = null;
    }
  });

  it("delivers a saved follow-up while its conversation title is pending", async () => {
    const initial = await askParrot(newTurn(), caller(alice));
    const chatId = initial.conversationRef!;
    // A saved thread may still have the placeholder after a failed title update.
    await db.chatHistory.update({ where: { id: chatId }, data: { conversationName: "New Conversation" } });
    vi.mocked(after).mockClear();
    const titleStarted = Promise.withResolvers<void>();
    const finishTitle = Promise.withResolvers<string>();
    flow.title.mockImplementationOnce(() => { titleStarted.resolve(); return finishTitle.promise; });
    const turn = { ...newTurn(), question: "How can I practice that?", conversationRef: chatId };
    const asking = askParrot(turn, caller(alice));
    try {
      expect(await Promise.race([asking.then(() => "answer"), titleStarted.promise.then(() => "title")])).toBe("answer");
      const result = await asking;
      expect(result).toMatchObject({ answer, requestId: turn.requestId, conversationRef: chatId });
      expect(await db.chatMessage.count({ where: { chatId, requestId: turn.requestId, sender: "parrot" } })).toBe(1);

      const titleJob = vi.mocked(after).mock.lastCall?.[0];
      if (typeof titleJob !== "function") throw new Error("Missing title job");
      // Both requests can finish before their background jobs get CPU time.
      const next = await askParrot({ ...newTurn(), conversationRef: chatId }, caller(alice));
      expect(next.answer).toBe(answer);
      expect(after).toHaveBeenCalledTimes(2);
      const laterJob = vi.mocked(after).mock.lastCall?.[0];
      if (typeof laterJob !== "function") throw new Error("Missing later title job");
      const pendingTitle = titleJob();
      await titleStarted.promise;
      const calls = flow.title.mock.calls.length;
      await laterJob();
      expect(flow.title).toHaveBeenCalledTimes(calls);
      finishTitle.resolve("Patience");
      await pendingTitle;
      expect((await db.chatHistory.findUniqueOrThrow({ where: { id: chatId } })).conversationName).toBe("Patience");
    } finally {
      finishTitle.resolve("Patience");
      await asking;
    }
  });

  it("allows a guest to retry an interrupted question with the original requestId", async () => {
    const turn = newTurn();
    flow.beforeAnswer.mockRejectedValueOnce(new Error("Provider unavailable"));
    await expect(askParrot(turn, caller(null))).rejects.toThrow("The answer did not finish");
    await expect(askParrot(turn, caller(null))).resolves.toMatchObject({ answer });
  });

  it("replays a completed guest answer at the quota limit until its original retry window expires", async () => {
    const turn = newTurn();
    const guest = caller(null, randomUUID());
    const first = await askParrot(turn, guest);
    const generations = flow.histories.length;
    const quota = vi.mocked(consumeMcpCallerLimit);
    quota.mockRejectedValue(new McpLimitError("Caller rate limit reached.", 429));
    try {
      const calls = quota.mock.calls.length;
      expect(await askParrot(turn, guest)).toEqual(first);
      await expect(askParrot({ ...turn, question: "A different question" }, guest)).rejects.toThrow("different");
      expect(quota.mock.calls).toHaveLength(calls);
      const fresh = newTurn();
      await expect(askParrot(fresh, guest)).rejects.toThrow("rate limit");
      expect(await db.chatHistory.count({ where: { creationRequestId: fresh.requestId } })).toBe(0);
      const chat = await db.chatHistory.findFirstOrThrow({ where: { creationRequestId: turn.requestId } });
      await db.chatAnalyticsEvent.updateMany({
        where: { chatId: chat.id, kind: "created" }, data: { occurredAt: new Date(Date.now() - 25 * 3_600_000) },
      });
      await expect(askParrot(turn, guest)).rejects.toThrow("expired");
      expect(flow.histories).toHaveLength(generations);
    } finally {
      quota.mockResolvedValue(undefined);
    }
  });
});
