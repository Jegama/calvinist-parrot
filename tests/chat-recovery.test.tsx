// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import Home from "@/app/page";
import ChatPage from "@/app/[chatId]/page";
import { HeaderConfigProvider } from "@/components/providers/header-config-provider";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { chatLogoutKey } from "@/lib/question-draft";
import type { ChatMessageRecord } from "@/lib/chat-turns";
import type { CreateChatRequest, SendChatMessageRequest } from "@/lib/api/contracts/chat";

const { router, params, search } = vi.hoisted(() => ({
  search: new URLSearchParams(), router: { push: vi.fn(), replace: vi.fn() }, params: { chatId: "first-chat" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router, useParams: () => params, useSearchParams: () => search,
}));
vi.mock("@/components/chat/chat-shell", () => ({ ChatShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/chat/denomination-context-menu", () => ({ DenominationContextMenu: () => null }));
vi.mock("@/components/chat/edit-message-dialog", () => ({ EditMessageDialog: () => null }));
vi.mock("@/components/chat/message-actions", () => ({ MessageActions: () => null }));
vi.mock("@/components/MarkdownWithBibleVerses", () => ({ MarkdownWithBibleVerses: ({ content }: { content: string }) => <p>{content}</p> }));

const transport = vi.fn<typeof fetch>();
const longQuestion = "  What is patience?\n" + "A fictional example. ".repeat(80) + "\n ";
const timestamp = "2026-12-14T00:00:00.000Z";
let root: Root;
let container: HTMLDivElement;
let user: string | null;
let guest: string;
let rows: ChatMessageRecord[];
let create: (body: CreateChatRequest) => Response | Promise<Response>;
let send: (body: SendChatMessageRequest) => Response | Promise<Response>;
let offline: boolean;

const editor = () => container.querySelector("textarea")!;
const button = (label: string) => Array.from(container.querySelectorAll("button")).find(node => node.textContent === label);
const write = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), value);
  editor().dispatchEvent(new Event("input", { bubbles: true }));
});
const submitTwice = () => act(async () => {
  container.querySelector("form")!.requestSubmit();
  container.querySelector("form")!.requestSubmit();
});
function Logout() {
  const { logout } = useAuth();
  return <button onClick={() => void logout()}>Sign out</button>;
}
async function visit(page: "home" | "conversation" = "conversation") {
  await act(async () => { root.render(null); });
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider>
          <Logout />
          <HeaderConfigProvider>{page === "home" ? <Home /> : <ChatPage />}</HeaderConfigProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
  // Flush TanStack Query's scheduled update of the guest list.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
function saved(body: SendChatMessageRequest): ChatMessageRecord {
  return { id: body.messageId!, sender: "user", content: body.message, requestId: body.requestId };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.scrollTo = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  params.chatId = "first-chat";
  search.delete("autoSendMessageId");
  guest = "guest-one";
  user = null;
  offline = false;
  rows = [];
  create = send = () => { throw new TypeError("Offline"); };
  transport.mockImplementation(async (url, options) => {
    const headers: HeadersInit = user ? {} : { "x-parrot-guest-scope": guest };
    if (url === "/api/auth/me") return Response.json({ authenticated: Boolean(user), user: user && { $id: user } });
    if (url === "/api/auth/logout") return Response.json({ success: true });
    if (url === "/api/user-chats") return Response.json({ chats: [] }, { headers });
    if (url === "/api/web/chats") return create(JSON.parse(String(options?.body)));
    if (String(url).endsWith("/messages")) return send(JSON.parse(String(options?.body)));
    if (offline) throw new TypeError("Offline");
    const id = String(url).split("/").at(-1);
    if (id !== params.chatId && !rows.length) return new Response(null, { status: 404 });
    return Response.json({
      chat: {
        id, conversationName: "Patience", createdAt: timestamp, modifiedAt: timestamp, category: "", subcategory: "",
        issueType: "", denomination: "reformed-baptist", effectiveDenomination: "reformed-baptist",
      },
      messages: rows.map(row => ({ ...row, timestamp, chatId: id })),
    }, { headers });
  });
  vi.stubGlobal("fetch", transport);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it("keeps the exact failed draft editable across reloads, then resends once with the original IDs", async () => {
  const sends: SendChatMessageRequest[] = [];
  send = body => { sends.push(body); throw new TypeError("Dropped before delivery"); };
  await visit();
  await write(longQuestion);
  await submitTwice();
  expect(sends).toHaveLength(1);
  expect(button("Retry reply")).toBeUndefined();
  expect(container.textContent).toContain("Your question wasn’t sent");
  expect(editor().value).toBe(longQuestion);
  await visit();
  expect(editor().value).toBe(longQuestion);
  button("Edit question")!.click();
  expect(document.activeElement).toBe(editor());
  expect(button("Send again")).toBeDefined();
  await submitTwice();
  expect(sends).toHaveLength(2);
  expect(sends[1]).toEqual(sends[0]);
  expect(sends[1].retry).toBeUndefined();
  await write("A different question");
  await submitTwice();
  expect(sends[2].requestId).not.toEqual(sends[1].requestId);
});

it("checks an uncertain send without posting again, then retries only the acknowledged question", async () => {
  await visit();
  await write(longQuestion);
  send = body => {
    rows.push(saved(body));
    offline = true;
    throw new TypeError("Dropped acknowledgement");
  };
  await submitTwice();
  expect(button("Check again")).toBeDefined();
  expect(button("Retry reply")).toBeUndefined();
  expect(editor().value).toBe(longQuestion);
  await submitTwice();
  expect(rows).toHaveLength(1);
  offline = false;
  await act(async () => button("Check again")!.click());
  expect(editor().value).toBe("");
  expect(container.textContent).toContain("Your question was saved");
  await visit();
  const retries: SendChatMessageRequest[] = [];
  send = body => {
    retries.push(body);
    rows.push({ ...rows[0], id: "reply", sender: "parrot", content: "A saved answer" });
    return new Response(null, { status: 409 });
  };
  await act(async () => { button("Retry reply")!.click(); button("Retry reply")!.click(); });
  expect(retries).toEqual([expect.objectContaining({ retry: true, requestId: rows[0].requestId, messageId: rows[0].id })]);
  expect(container.textContent).toContain("A saved answer");
  expect(button("Retry reply")).toBeUndefined();
  expect(rows.filter(row => row.sender === "user")).toHaveLength(1);
});

it("discards an interrupted partial answer and preserves edits made before the stream started", async () => {
  await visit();
  await write(longQuestion);
  let respond!: () => void;
  send = body => new Promise(resolve => {
    respond = () => {
      rows.push(saved(body));
      const partial = JSON.stringify({ type: "parrot", requestId: body.requestId, content: "Partial answer" });
      resolve(new Response(partial, { headers: { "Content-Type": "application/x-ndjson" } }));
    };
  });
  await submitTwice();
  expect(editor().disabled).toBe(false);
  await write("A newer draft");
  await act(async () => respond());
  expect(editor().value).toBe("A newer draft");
  expect(container.textContent).not.toContain("Partial answer");
  expect(button("Retry reply")).toBeDefined();
  await visit();
  expect(editor().value).toBe("A newer draft");
});

it("removes partial text after an error even when done arrives and the transcript cannot refresh", async () => {
  await visit();
  await write(longQuestion);
  send = body => {
    offline = true;
    const events = [
      { type: "parrot", content: "Partial answer" },
      { type: "error", stage: "model", message: "Disconnected" },
      { type: "done" },
    ].map(event => JSON.stringify({ ...event, requestId: body.requestId })).join("\n");
    return new Response(events, { headers: { "Content-Type": "application/x-ndjson" } });
  };
  await submitTwice();
  expect(editor().value).toBe("");
  expect(container.textContent).not.toContain("Partial answer");
  expect(button("Retry reply")).toBeDefined();
});

it("keeps the earlier unsent text available without replacing a newer draft", async () => {
  await visit();
  await write(longQuestion);
  let reject!: () => void;
  send = () => new Promise((_, fail) => { reject = () => fail(new TypeError("Offline")); });
  await submitTwice();
  await write("A correction");
  await act(async () => reject());
  await visit();
  expect(editor().value).toBe("A correction");
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Earlier unsent question"]')?.value).toBe(longQuestion);
});

it.each(["home", "conversation"] as const)("keeps oversized questions editable on %s", async page => {
  await visit(page);
  const text = "x".repeat(20_001);
  await write(text);
  expect(editor().value).toBe(text);
  expect(container.textContent).toContain("20,000 characters");
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
});

it("never acknowledges a different question on conflict or offers to retry an older stopped turn", async () => {
  await visit();
  await write(longQuestion);
  send = body => {
    rows.push({ ...saved(body), content: "Different question" });
    return new Response(null, { status: 409 });
  };
  await submitTwice();
  expect(editor().value).toBe(longQuestion);
  rows.push({ ...rows[0], sender: "system_stopped", id: "stopped" });
  rows.push({ ...rows[0], requestId: "later", id: "later-user", content: "Later question" });
  rows.push({ ...rows[0], requestId: "later", id: "answer", content: "Later answer", sender: "parrot" });
  await visit();
  expect(button("Retry reply")).toBeUndefined();
});

it("uses the same creation ID across a reload and recovers a lost creation response by transcript", async () => {
  const creates: CreateChatRequest[] = [];
  create = body => {
    creates.push(body);
    if (creates.length === 2) rows.push({ sender: "user", content: body.initialQuestion, id: "initial", requestId: body.requestId });
    throw new TypeError("Dropped connection");
  };
  await visit("home");
  await write(longQuestion);
  await submitTwice();
  expect(creates).toHaveLength(1);
  expect(button("Send again")).toBeDefined();
  await visit("home");
  expect(editor().value).toBe(longQuestion);
  await submitTwice();
  expect(creates).toHaveLength(2);
  expect(creates[0]).toEqual(creates[1]);
  expect(router.push).toHaveBeenCalledExactlyOnceWith(`/${creates[0].clientChatId}?autoSendMessageId=initial`);
  expect(editor().value).toBe("");
});

it("skips a stale auto-send when a newer question followed a lost creation response", async () => {
  await visit("home");
  await write("First question");
  let created = "";
  create = body => {
    created = body.clientChatId!;
    rows.push({ id: "first", sender: "user", content: body.initialQuestion, requestId: body.requestId });
    offline = true;
    throw new TypeError("Dropped acknowledgement");
  };
  await submitTwice();
  expect(button("Check again")).toBeDefined();
  rows.push({ id: "second", sender: "user", content: "Later question", requestId: "second" });
  offline = false;
  await visit("home");
  expect(router.push).toHaveBeenCalledExactlyOnceWith(`/${created}`);
  expect(editor().value).toBe("");

  // A URL generated before the follow-up must be safe to revisit too.
  params.chatId = created;
  search.set("autoSendMessageId", "first");
  await visit();
  expect(router.replace).toHaveBeenCalledWith(`/${created}`);
  expect(transport.mock.calls.some(([url]) => String(url).endsWith("/messages"))).toBe(false);
});

it("clears drafts on return after missing another tab’s logout without clearing subsequent edits", async () => {
  user = "account-one";
  let marker = "previous-logout";
  vi.stubGlobal("localStorage", { getItem: () => marker });
  await visit();
  await write("Old session");
  await act(async () => root.render(null));
  marker = "later-logout";
  await visit();
  expect(editor().value).toBe("");
  expect(window.sessionStorage.getItem(chatLogoutKey)).toBe(marker);
  await write("New session");
  await visit();
  expect(editor().value).toBe("New session");
});

it("keeps new, existing, guest and account drafts separate and clears only chat drafts on logout", async () => {
  await visit("home");
  await write("Private guest");
  await visit();
  expect(editor().value).toBe("");
  await write("Follow-up");
  guest = "guest-two";
  await visit();
  expect(editor().value).toBe("");
  await visit("home");
  expect(editor().value).toBe("");
  user = "account-one";
  await visit("home");
  expect(editor().value).toBe("");
  await write("Private account");
  user = "account-two";
  await visit("home");
  expect(editor().value).toBe("");
  user = "account-one";
  await visit("home");
  expect(editor().value).toBe("Private account");
  window.sessionStorage.setItem("unrelated", "keep");
  await act(async () => button("Sign out")!.click());
  expect(Object.keys(window.sessionStorage)).toEqual(["unrelated"]);
});

it.each([true, false])("checks a lost logout response before clearing tab drafts (still signed in: %s)", async signedIn => {
  user = "account-one";
  const broadcast = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: broadcast });
  await visit();
  await write("Private draft");
  transport.mockRejectedValueOnce(new TypeError("Dropped logout response"));
  if (!signedIn) user = null;
  await act(async () => button("Sign out")!.click());
  expect(transport).toHaveBeenLastCalledWith("/api/auth/me", expect.objectContaining({ cache: "no-store" }));
  if (signedIn) expect(broadcast).not.toHaveBeenCalled();
  else expect(broadcast).toHaveBeenCalledWith(chatLogoutKey, expect.any(String));
  expect(Object.keys(window.sessionStorage)).toHaveLength(signedIn ? 1 : 0);
});

it("keeps typing and sending usable when session storage is unavailable", async () => {
  await visit();
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("quota"); });
  await write(longQuestion);
  expect(container.textContent).toContain("Keep this tab open");
  await submitTwice();
  expect(editor().value).toBe(longQuestion);
  expect(editor().disabled).toBe(false);
});
