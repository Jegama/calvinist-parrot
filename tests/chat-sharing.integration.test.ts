import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { GET as inspect, POST as issue, DELETE as revoke } from "@/app/api/web/chats/[chatId]/share/route";
import { POST as read } from "@/app/api/web/shared/read/route";
import { POST as continueChat } from "@/app/api/web/shared/continue/route";
import { GET as transcript } from "@/app/api/web/chats/[chatId]/route";
import { POST as sendMessage } from "@/app/api/web/chats/[chatId]/messages/route";
import { POST as branch } from "@/app/api/parrot-chat/branch/route";
import { DELETE as deleteChat, GET as history, PATCH as renameChat } from "@/app/api/user-chats/route";
import { accountDraftScope } from "@/lib/question-draft";
import { transferGuestChatsToUser } from "@/lib/chat-transfer";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

const owner = randomUUID();
const viewer = randomUUID();
const source = randomUUID();
const otherViewer = randomUUID();
let signedIn: string | null = null;
let db: PrismaClient;
const afterResponse: Array<() => Promise<void>> = [];
const extraction = vi.fn();
const agentInput = vi.fn();
vi.mock("next/server", async actual => ({
  ...await actual<typeof import("next/server")>(),
  after: (callback: () => Promise<void>) => afterResponse.push(callback),
}));
vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUserId: async () => signedIn }));
vi.mock("@/lib/guest", () => ({
  resolveChatActor: async () => signedIn ? { kind: "authenticated", userId: signedIn } : { kind: "guest", guestId: owner },
  getChatActorId: (actor: {userId?: string; guestId?: string}) => actor.userId ?? actor.guestId,
}));
vi.mock("@/utils/memoryExtraction", () => ({ updateUserMemoriesFromConversation: (...args: unknown[]) => extraction(...args) }));
vi.mock("@/utils/generateConversationName", () => ({ generateConversationName: async () => "A new branch" }));
vi.mock("@/utils/langChainAgents/tools", () => ({ toolsArray: [] }));
vi.mock("@/utils/langChainAgents/mainAgent", () => ({
  getParrotWorkflow: async () => ({
    async *stream(input: unknown, options: unknown) {
      agentInput(input, options);
      yield ["messages", [{ contentBlocks: [{ text: "A new reply." }] }, { langgraph_node: "model" }]];
    },
  }),
}));

const endpoint = "http://localhost";
const context = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const post = (body: unknown) => new Request(endpoint, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
const inspectSource = () => inspect(new Request(endpoint), context(source));
const issueLink = (action: "create" | "regenerate") => issue(post({ action }), context(source));
const revokeSource = () => revoke(new Request(endpoint, { method: "DELETE" }), context(source));
const copy = (token: string) => continueChat(post({ token }));
const drop = (chatId: string) => deleteChat(new Request(`${endpoint}/api/user-chats?chatId=${chatId}`, { method: "DELETE" }));

describe.skipIf(!databaseUrl)("sharing through the web routes and PostgreSQL", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await db.chatHistory.create({
      data: { id: source, userId: owner, denomination: "private-denomination", conversationName: "private-title",
        category: "private-category", subcategory: "private-subcategory", issue_type: "private-issue" },
    });
    const timestamp = Date.now();
    await db.chatMessage.createMany({ data: [
      { sender: "user", content: "I grew up in Vermont." },
      { sender: "tool_summary", content: '{"raw":"private-memory","content":"private-process"}' },
      { sender: "parrot", content: "Read John 3:16. <!-- private-annotation -->" },
    ].map((row, index) => ({ ...row, chatId: source, timestamp: new Date(timestamp + index), requestId: "private-request" })) });
  });

  afterAll(async () => {
    const owners = [owner, viewer, otherViewer];
    await db.$executeRaw`DELETE FROM "AnalyticsEngagementEvent" e USING "ChatAnalyticsEvent" a
      WHERE e.feature = 'chat' AND e."flowId" = a."operationId" AND a."accountId" = ANY(${owners}::text[])`;
    await db.chatAnalyticsEvent.deleteMany({ where: { accountId: { in: owners } } });
    await db.chatMessage.deleteMany({ where: { chat: { userId: { in: owners } } } });
    await db.chatHistory.deleteMany({ where: { userId: { in: owners } } });
    await db.mcpAccountIdentity.deleteMany({ where: { userId: { in: owners } } });
    await db.$disconnect();
  });

  it("rejects a history refresh for a different account before returning any chat titles", async () => {
    signedIn = owner;
    const read = async (account: string) => history(new Request(endpoint, {
      headers: { "x-parrot-draft-scope": await accountDraftScope(account) },
    }));
    const changed = await read(viewer);
    expect(changed.status).toBe(412);
    expect(await changed.text()).not.toContain("private-title");
    expect(await (await read(owner)).json()).toMatchObject({ chats: [{ id: source, conversationName: "private-title" }] });
    expect((await history(new Request(endpoint))).status).toBe(200);
  });

  it("keeps the saved conversation unchanged when a history edit outlasts the guest view", async () => {
    const chatId = randomUUID();
    await db.chatHistory.create({ data: {
      id: chatId, userId: owner, conversationName: "Wednesday", category: "", issue_type: "", subcategory: "",
    } });
    signedIn = null;
    const guest = (await history(new Request(endpoint))).headers.get("x-parrot-guest-scope")!;
    const rename = (scope: string) => renameChat(new Request(endpoint, {
      method: "PATCH", headers: { "x-parrot-draft-scope": scope },
      body: JSON.stringify({ chatId, conversationName: "Friday" }),
    }));
    const remove = (scope: string) => deleteChat(new Request(`${endpoint}/api/user-chats?chatId=${chatId}`, {
      method: "DELETE", headers: { "x-parrot-draft-scope": scope },
    }));
    signedIn = owner;
    expect((await rename(guest)).status).toBe(412);
    expect((await remove(guest)).status).toBe(412);
    expect(await db.chatHistory.findUnique({ where: { id: chatId } })).toMatchObject({ conversationName: "Wednesday" });
    const current = await accountDraftScope(owner);
    expect(await (await rename(current)).json()).toMatchObject({ chat: { id: chatId, conversationName: "Friday" } });
    expect(await (await remove(current)).json()).toEqual({ success: true, chatId });
  });

  it.each(["PATCH", "DELETE"].flatMap(method =>
    ["absent", "deleted", "deleted legacy", "transferred"].map(state => ({ method, state })),
  ))("distinguishes a missing $method target from an ownership change ($state)", async ({ method, state }) => {
    signedIn = null;
    const chatId = randomUUID();
    const previous = await db.chatHistory.create({ data: {
      id: chatId, userId: owner, conversationName: "Previous title", category: "", issue_type: "", subcategory: "",
    } });
    const guest = (await history(new Request(endpoint))).headers.get("x-parrot-guest-scope")!;
    const headers = new Headers({ "x-parrot-draft-scope": guest });
    if (state !== "deleted legacy") headers.set("x-parrot-chat-version", previous.modifiedAt.toISOString());
    if (state === "transferred") {
      await db.chatHistory.update({ where: { id: chatId }, data: { userId: viewer } });
    } else {
      await db.chatHistory.delete({ where: { id: chatId } });
    }
    // Replay only the initial ownership read from before the change. The
    // conditional write and the subsequent lookup both use PostgreSQL.
    const lookup = vi.spyOn(db.chatHistory, "findUnique");
    if (state !== "absent") lookup.mockResolvedValueOnce(previous);
    try {
      const response = method === "PATCH"
        ? await renameChat(new Request(endpoint, { method, headers, body: JSON.stringify({ chatId, conversationName: "After" }) }))
        : await deleteChat(new Request(`${endpoint}/api/user-chats?chatId=${chatId}`, { method, headers }));
      expect(response.status).toBe(state === "transferred" ? 412 : 404);
      expect(await response.json()).toEqual({ error: state === "transferred" ? "Chat session changed" : "Chat not found" });
    } finally {
      lookup.mockRestore();
    }
    const result = await db.chatHistory.findUnique({ where: { id: chatId } });
    if (state === "transferred") expect(result).toMatchObject({ userId: viewer, conversationName: "Previous title" });
    else expect(result).toBeNull();
  });

  it.each([false, true])("accepts only one rename per observed version and rejects stale deletion (signed in %s)", async account => {
    const chatId = randomUUID();
    signedIn = account ? owner : null;
    // A timestamp ahead of the handler clock forces a one-millisecond
    // increment even if both competing requests run in the same clock tick.
    const observed = new Date(Date.now() + 60_000);
    await db.chatHistory.create({ data: {
      id: chatId, userId: owner, conversationName: "Initial", modifiedAt: observed,
      category: "", issue_type: "", subcategory: "",
      messages: { create: { sender: "user", content: "Keep this message" } },
    } });
    const scope = account ? await accountDraftScope(owner)
      : (await history(new Request(endpoint))).headers.get("x-parrot-guest-scope")!;
    const headers = (version: string) => ({ "x-parrot-draft-scope": scope, "x-parrot-chat-version": version });
    const rename = (version: string, conversationName: string) => renameChat(new Request(endpoint, {
      method: "PATCH", headers: headers(version), body: JSON.stringify({ chatId, conversationName }),
    }));
    const remove = (version: string) => deleteChat(new Request(`${endpoint}/api/user-chats?chatId=${chatId}`, {
      method: "DELETE", headers: headers(version),
    }));
    const original = observed.toISOString();
    expect((await rename("not a date", "Invalid")).status).toBe(400);
    expect((await remove("")).status).toBe(400);
    const competing = await Promise.all([rename(original, "First name"), rename(original, "Second name")]);
    expect(competing.map(response => response.status).sort()).toEqual([200, 409]);
    const { chat } = await competing.find(response => response.ok)!.json();
    expect(chat.modifiedAt).toBe(new Date(observed.getTime() + 1).toISOString());
    expect((await rename(original, "Delayed change")).status).toBe(409);
    expect((await remove(original)).status).toBe(409);
    const saved = await db.chatHistory.findUniqueOrThrow({ where: { id: chatId }, include: { messages: true } });
    expect(saved.conversationName).toBe(chat.conversationName);
    expect(saved.messages.map(message => message.content)).toEqual(["Keep this message"]);
    expect((await remove(chat.modifiedAt)).status).toBe(200);
    expect(await db.chatMessage.count({ where: { chatId } })).toBe(0);
    expect(await db.chatHistory.findUnique({ where: { id: chatId } })).toBeNull();
  });

  it("isolates the owner, freezes and rotates snapshots, and creates independent, replay-safe viewer copies", async () => {
    for (const actor of [null, viewer]) {
      signedIn = actor;
      const expected = actor ? 404 : 401;
      for (const response of [await inspectSource(), await issueLink("create"), await issueLink("regenerate"), await revokeSource()]) {
        expect(response.status).toBe(expected);
      }
    }
    signedIn = owner;
    expect(await (await inspectSource()).json()).toEqual({ active: false, expiresAt: null });
    const issuances = await Promise.all([issueLink("create"), issueLink("create")]);
    expect(issuances.map(response => response.status).sort()).toEqual([200, 409]);
    const { token, expiresAt } = await issuances.find(response => response.ok)!.json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(+new Date(expiresAt) - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(await (await inspectSource()).json()).toEqual({ active: true, expiresAt });
    const secretAtRest = await db.chatShare.findUniqueOrThrow({ where: { chatId: source } });
    expect(secretAtRest.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(secretAtRest)).not.toContain(token);

    // A guessed or malformed token, including a chat ID in place of the token, discloses nothing.
    expect((await read(post({ token: source }))).status).toBe(404);
    expect((await read(post({ token: "A".repeat(43) }))).status).toBe(404);
    signedIn = null;
    const allowed = [{ sender: "user", content: "I grew up in Vermont." }, { sender: "parrot", content: "Read John 3:16." }];
    expect(await (await read(post({ token }))).json()).toEqual({ messages: allowed });
    expect((await copy(token)).status).toBe(401);
    await db.chatMessage.create({ data: { chatId: source, sender: "user", content: "A later question." } });
    expect(await (await read(post({ token }))).json()).toEqual({ messages: allowed });

    signedIn = viewer;
    const copies = await Promise.all([copy(token), copy(token)]);
    const [{ chatId }, replay] = await Promise.all(copies.map(response => response.json()));
    expect(replay).toEqual({ chatId });
    expect(chatId).toBeTruthy();
    expect(chatId).not.toBe(source);
    // Legacy UUID guest cookies cannot claim either account's conversation at login.
    await transferGuestChatsToUser(viewer, otherViewer);
    await transferGuestChatsToUser(owner, otherViewer);
    expect((await db.chatHistory.findUniqueOrThrow({ where: { id: source } })).userId).toBe(owner);
    const stored = await db.chatHistory.findUniqueOrThrow({ where: { id: chatId } });
    expect(stored).toMatchObject({ userId: viewer, sharedFromChatId: source, sharedFromSnapshotId: secretAtRest.snapshotId,
      category: "", subcategory: "", denomination: "reformed-baptist", issue_type: "" });
    const visible = await (await transcript(new Request(endpoint), context(chatId))).text();
    expect(visible).not.toContain(source);
    expect(visible).not.toMatch(/private-|sharedFrom|sharedContext/);
    expect((await transcript(new Request(endpoint), context(source))).status).toBe(403);
    const streamed = await sendMessage(post({ requestId: randomUUID(), message: "What can I read next?" }), context(chatId));
    expect(await streamed.text()).toContain('"type":"done"');
    for (const work of afterResponse.splice(0)) await work();
    const [{ messages }, options] = agentInput.mock.calls.at(-1)!;
    expect(messages.map((row: { content: string }) => row.content)).toEqual(expect.arrayContaining([
      "I grew up in Vermont.", "Read John 3:16.", "What can I read next?",
    ]));
    expect(options.configurable).toMatchObject({ thread_id: chatId, userId: viewer });
    const [memoryOwner, memory] = extraction.mock.calls.at(-1)!;
    expect(memoryOwner).toBe(viewer);
    expect(memory.map((row: { content: string }) => row.content)).toEqual(["What can I read next?", "A new reply."]);
    const later = await db.chatMessage.findFirstOrThrow({ where: { chatId, content: "What can I read next?" } });
    const edited = await branch(post({ sourceChatId: chatId, sourceMessageId: later.id, editedText: "An edited question." }));
    const { chatId: branchId } = await edited.json();
    expect(await db.chatMessage.count({ where: { chatId: branchId, sharedContext: true } })).toBe(2);
    expect(await db.chatMessage.count({ where: { chatId: source } })).toBe(4);

    signedIn = otherViewer;
    const second = await (await copy(token)).json();
    expect(second.chatId).not.toBe(chatId);
    expect((await drop(second.chatId)).ok).toBe(true);
    expect(await db.chatMessage.count({ where: { chatId: source } })).toBe(4);

    signedIn = owner;
    expect((await issue(post({ action: "regenerate", userId: viewer }), context(source))).status).toBe(400);
    const fresh = await (await issueLink("regenerate")).json();
    expect(fresh.token).not.toBe(token);
    expect((await read(post({ token }))).status).toBe(404);
    expect((await copy(token)).status).toBe(404);
    expect(await (await read(post({ token: fresh.token }))).json()).toEqual({
      messages: [...allowed, { sender: "user", content: "A later question." }],
    });
    await db.chatShare.update({ where: { chatId: source }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await read(post({ token: fresh.token }))).status).toBe(404);
    expect((await copy(fresh.token)).status).toBe(404);
    expect(await (await inspectSource()).json()).toEqual({ active: false, expiresAt: null });
    const next = await (await issueLink("create")).json();
    expect((await revokeSource()).status).toBe(204);
    expect((await read(post({ token: next.token }))).status).toBe(404);
    expect((await copy(next.token)).status).toBe(404);

    const beforeDeletion = await (await issueLink("create")).json();
    expect((await drop(source)).ok).toBe(true);
    expect((await read(post({ token: beforeDeletion.token }))).status).toBe(404);
    signedIn = viewer;
    expect((await transcript(new Request(endpoint), context(chatId))).status).toBe(200);
  });
});
