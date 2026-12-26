// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import Home from "@/app/page";
import ChatPage from "@/app/[chatId]/page";
import { HeaderConfigProvider } from "@/components/providers/header-config-provider";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { chatLogoutCookie, chatLogoutKey, questionDraftKey } from "@/lib/question-draft";
import type { ChatMessageRecord } from "@/lib/chat-turns";
import type { CreateChatRequest, SendChatMessageRequest } from "@/lib/api/contracts/chat";

const { router, params, search } = vi.hoisted(() => ({
  search: new URLSearchParams(), router: { push: vi.fn(), replace: vi.fn() }, params: { chatId: "first-chat" },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => router, useParams: () => params, useSearchParams: () => search,
}));
vi.mock("@/components/chat/chat-shell", () => ({
  ChatShell: ({ children, chats, history, onDelete }: {
    children: ReactNode; chats: { conversationName: string }[]; onDelete: (id: string, version: string) => Promise<void>;
    history: { status: string; retry: () => void };
  }) =>
    <main>
      <nav>{chats.map(chat => chat.conversationName).join(" ")}</nav>
      {history.status === "error" && <button onClick={history.retry}>Retry history</button>}
      <button onClick={() => void onDelete("private", timestamp).catch(() => {})}>Delete test chat</button>
      {children}
    </main>,
}));
vi.mock("@/components/chat/denomination-context-menu", () => ({ DenominationContextMenu: () => null }));
vi.mock("@/components/chat/edit-message-dialog", () => ({
  EditMessageDialog: ({ onConfirm, open, initialValue }: {
    onConfirm: (message: { id: string }, text: string) => Promise<void>; open: boolean; initialValue?: string;
  }) => <>
    <button onClick={() => void onConfirm({ id: "first" }, "  Edited\n")}>Branch test chat</button>
    {open && <output>{initialValue}</output>}
  </>,
}));
vi.mock("@/components/chat/message-actions", () => ({ MessageActions: () => null }));
vi.mock("@/components/MarkdownWithBibleVerses", () => ({ MarkdownWithBibleVerses: ({ content }: { content: string }) => <p>{content}</p> }));

const transport = vi.fn<typeof fetch>();
const longQuestion = "  What is patience?\n" + "A fictional example. ".repeat(80) + "\n ";
const timestamp = "2026-12-14T00:00:00.000Z";
let root: Root;
let container: HTMLDivElement;
let user: string | null;
let guest: string;
let history: () => Response | Promise<Response>;
let rows: ChatMessageRecord[];
let create: (body: CreateChatRequest) => Response | Promise<Response>;
let send: (body: SendChatMessageRequest) => Response | Promise<Response>;
let offline: boolean;
let generation: string | null;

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
async function recheckSession() {
  await act(async () => { button("Check again")!.click(); });
  // Flush auth, then the query scheduled when that session becomes active.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor().disabled).toBe(false);
  });
}
const transition = (type: "pagehide" | "pageshow") => act(async () => {
  window.dispatchEvent(Object.assign(new Event(type), { persisted: true }));
});
function Logout() {
  const { logout } = useAuth();
  return <button onClick={() => void logout()}>Sign out</button>;
}
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function visit(page: "home" | "conversation" = "conversation", client = newClient()) {
  await act(async () => { root.render(null); });
  await navigate(page, client);
}

// Route changes retain both the auth provider and the history cache.
async function navigate(page: "home" | "conversation" | "away", client: QueryClient, strict = false) {
  await act(async () => {
    const app = (
      <QueryClientProvider client={client}>
        <AuthProvider>
          <Logout />
          <HeaderConfigProvider>{page === "home" ? <Home /> : page === "conversation" ? <ChatPage /> : null}</HeaderConfigProvider>
        </AuthProvider>
      </QueryClientProvider>
    );
    root.render(strict ? <StrictMode>{app}</StrictMode> : app);
  });
  // The account list also awaits Web Crypto before sending its request.
  // Let that work finish before scripting the next response (e.g. logout).
  // Some guest cases deliberately hold the list response open.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    if (user) expect(client.isFetching({ queryKey: ["chat-list"] })).toBe(0);
  });
}
function saved(body: SendChatMessageRequest): ChatMessageRecord {
  return { id: body.messageId!, sender: "user", content: body.message, requestId: body.requestId };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const localStorage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => localStorage.get(key) ?? null,
    setItem: (key: string, value: string) => localStorage.set(key, value),
  });
  HTMLElement.prototype.scrollTo = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  params.chatId = "first-chat";
  search.delete("autoSendMessageId");
  guest = "guest-one";
  history = () => Response.json({ chats: [] }, { headers: user ? {} : { "x-parrot-guest-scope": guest } });
  user = null;
  offline = false;
  generation = null;
  rows = [];
  create = send = () => { throw new TypeError("Offline"); };
  transport.mockImplementation(async (url, options) => {
    const headers: HeadersInit = user ? {} : { "x-parrot-guest-scope": guest };
    if (url === "/api/auth/me") return Response.json({ authenticated: Boolean(user), user: user && { $id: user } });
    if (url === "/api/auth/logout") return Response.json({ success: true });
    if (url === "/api/user-chats") return history();
    if (url === "/api/web/chats") return create(JSON.parse(String(options?.body)));
    if (String(url).endsWith("/messages")) return send(JSON.parse(String(options?.body)));
    if (String(url).endsWith("/stop")) {
      generation = null;
      return Response.json({ stopped: true, completed: false });
    }
    if (generation) {
      headers["x-parrot-active-request"] = "running";
      headers["x-parrot-generation"] = generation;
    }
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
  document.cookie = `${chatLogoutCookie}=; Path=/; Max-Age=0`;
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
  expect(container.querySelector("h1")?.textContent).toBe("Calvinist Parrot");
  expect(container.querySelector('button[type="submit"]')?.textContent).toBe("Send");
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

it("blocks a duplicate reply after reload, then stops only the active generation and retains typed text", async () => {
  rows.push({ id: "initial", sender: "user", content: "Initial question", requestId: "running" });
  generation = "worker-one";
  search.set("autoSendMessageId", "initial");
  await visit();
  expect(button("Retry reply")).toBeUndefined();
  expect(container.textContent).toContain("Parrot is still replying");
  await write("A pending follow-up");
  await submitTwice();
  expect(transport.mock.calls.some(([url]) => String(url).endsWith("/messages"))).toBe(false);
  await act(async () => { button("Stop")!.click(); button("Stop")!.click(); });
  const stops = transport.mock.calls.filter(([url]) => String(url).endsWith("/stop"));
  expect(stops).toHaveLength(1);
  expect(new Headers(stops[0][1]?.headers).get("x-parrot-generation")).toBe("worker-one");
  expect(button("Retry reply")).toBeDefined();
  expect(editor().value).toBe("A pending follow-up");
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

it.each(["home", "conversation"] as const)("retires the cached %s editor on same-account login after a storage-blocked logout", async page => {
  user = "account-one";
  vi.stubGlobal("localStorage", { getItem: () => null });
  await visit(page);
  await write("Saved before logout");
  const storage = Object.getPrototypeOf(window.sessionStorage);
  vi.spyOn(storage, "setItem").mockImplementation(() => { throw new Error("quota"); });
  vi.spyOn(storage, "removeItem").mockImplementation(() => { throw new Error("disabled"); });
  await write("Memory only before logout");
  await transition("pagehide");
  document.cookie = `${chatLogoutCookie}=${crypto.randomUUID()}; Path=/`;
  await transition("pageshow");
  expect(container.querySelector("textarea")).toBeNull();
  expect(transport.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
  // Even if the old value cannot be removed, a fresh page must not read it.
  expect(Object.keys(window.sessionStorage)).toHaveLength(1);
  await visit(page);
  expect(editor().value).toBe("");
});

it("keeps a newer document's post-login draft when the signed-out page comes back", async () => {
  user = "account-one";
  await visit("home");
  await write("Old session");
  await transition("pagehide");
  const next = crypto.randomUUID();
  document.cookie = `${chatLogoutCookie}=${next}; Path=/`;
  const key = questionDraftKey(user, null, undefined, next)!;
  window.sessionStorage.setItem(key, JSON.stringify({ text: "New session" }));
  await transition("pageshow");
  expect(container.querySelector("textarea")).toBeNull();
  await visit("home");
  expect(editor().value).toBe("New session");
});

it("keeps post-login edits when a previous logout callback resumes late", async () => {
  user = "account-one";
  await visit("home");
  await write("Before logout");
  const result = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(result.promise);
  await act(async () => button("Sign out")!.click());
  await transition("pagehide");
  const next = crypto.randomUUID();
  document.cookie = `${chatLogoutCookie}=${next}; Path=/`;
  const key = questionDraftKey(user, null, undefined, next)!;
  window.sessionStorage.setItem(key, JSON.stringify({ text: "After login" }));
  await transition("pageshow");
  await act(async () => result.resolve(Response.json({ success: true })));
  expect(window.localStorage.getItem(chatLogoutKey)).toBe(next);
  await visit("home");
  expect(editor().value).toBe("After login");
});

it.each(["home", "conversation"] as const)("verifies the cached account before restoring %s after client navigation", async page => {
  const client = newClient();
  user = "account-one";
  history = () => Response.json({ chats: [{ id: "old", conversationName: "A private title", modifiedAt: timestamp }] });
  await visit(page, client);
  await write("A private question");
  await navigate("away", client);
  const chatId = page === "home" ? undefined : params.chatId;
  const previous = questionDraftKey(user, null, chatId)!;
  window.sessionStorage.setItem(previous, JSON.stringify({
    text: "A private question",
    attempt: { text: "A private question", clientId: crypto.randomUUID(), requestId: crypto.randomUUID() },
  }));
  user = "account-two";
  history = () => Response.json({ chats: [] });
  const lookup = Promise.withResolvers<Response>();
  transport.mockClear().mockReturnValueOnce(lookup.promise);
  await navigate(page, client);
  expect(transport).toHaveBeenCalledExactlyOnceWith("/api/auth/me", expect.objectContaining({ cache: "no-store" }));
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toContain("A private");
  await act(async () => lookup.resolve(new Response(null, { status: 503 })));
  expect(button("Check again")).toBeDefined();
  expect(container.querySelector("textarea")).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
  await recheckSession();
  expect(editor().value).toBe("");
  expect(container.textContent).not.toContain("A private");
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/me")).toHaveLength(2);
  expect(transport.mock.calls.filter(([url]) => String(url).startsWith("/api/web/chats/"))).toHaveLength(chatId ? 1 : 0);
  await write("B edit");
  expect(window.sessionStorage.getItem(questionDraftKey(user, null, chatId)!)).toContain("B edit");
  expect(window.sessionStorage.getItem(previous)).toContain("A private question");
});

it("checks a returning account once in Strict Mode and restores its draft during a history outage", async () => {
  user = "account-one";
  const client = newClient();
  await navigate("home", client, true);
  await write(longQuestion);
  await navigate("away", client, true);
  client.clear();
  history = () => new Response(null, { status: 503 });
  transport.mockClear();
  await navigate("home", client, true);
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/me")).toHaveLength(1);
  expect(editor().disabled).toBe(false);
  expect(editor().value).toBe(longQuestion);
});

it("defers an initial reply on a changed chat route until the current account is verified", async () => {
  const client = newClient();
  user = "account-one";
  await visit("conversation", client);
  await write("Only for the first chat");
  params.chatId = "new-chat";
  search.set("autoSendMessageId", "initial");
  rows.push({ id: "initial", sender: "user", content: "Saved question", requestId: "new" });
  const lookup = Promise.withResolvers<Response>();
  transport.mockClear().mockReturnValueOnce(lookup.promise);
  await navigate("conversation", client);
  expect(transport).toHaveBeenCalledExactlyOnceWith("/api/auth/me", expect.anything());
  expect(container.querySelector("textarea")).toBeNull();
  await act(async () => lookup.resolve(Response.json({ authenticated: true, user: { $id: user } })));
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(transport.mock.calls.filter(([url]) => url === "/api/web/chats/new-chat/messages")).toHaveLength(1);
  });
  expect(router.replace).toHaveBeenCalledExactlyOnceWith("/new-chat");
  expect(editor().value).toBe("");
});

it("keeps a cached guest draft hidden until this mount verifies the guest scope", async () => {
  const client = newClient();
  await visit("home", client);
  await write("First guest’s question");
  guest = "guest-two";
  let fail!: () => void;
  transport.mockResolvedValueOnce(Response.json({ authenticated: false }))
    .mockImplementationOnce(() => new Promise((_, reject) => {
      fail = () => reject(new TypeError("Offline"));
    }));
  await visit("home", client);
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  await act(async () => fail());
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(button("Check again")).toBeDefined();
  });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  await recheckSession();
  expect(editor().value).toBe("");
});

it("blocks submission while an explicit guest retry is pending, even with client retries configured", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 250 } } });
  await visit("home", client);
  await write(longQuestion);
  guest = "guest-two";
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await act(async () => { await client.invalidateQueries({ queryKey: ["chat-list"] }); });
  expect(transport.mock.calls.filter(([url]) => url === "/api/user-chats")).toHaveLength(2);
  const next = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(next.promise);
  let refreshing!: Promise<void>;
  await act(async () => {
    refreshing = client.invalidateQueries({ queryKey: ["chat-list"] });
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  await submitTwice();
  expect(transport.mock.calls.some(([url]) => url === "/api/web/chats")).toBe(false);
  await act(async () => { next.resolve(await history()); await refreshing; });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor()?.disabled).toBe(false);
  });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(false);
});

it("keeps previous guest titles hidden when a transcript succeeds before the list fails", async () => {
  const client = newClient();
  history = () => Response.json({
    chats: [{ id: "private", conversationName: "Previous guest title", modifiedAt: timestamp }],
  }, { headers: { "x-parrot-guest-scope": guest } });
  await visit("home", client);
  const sidebar = () => container.querySelector("nav")!.textContent;
  expect(sidebar()).toBe("Previous guest title");
  guest = "guest-two";
  let fail!: () => void;
  history = () => new Promise(resolve => { fail = () => resolve(new Response(null, { status: 503 })); });
  rows.push({ id: "new", sender: "user", content: "New guest transcript", requestId: "request" });
  await visit("conversation", client);
  expect(container.textContent).toContain("New guest transcript");
  expect(sidebar()).toBe("");
  await act(async () => { fail(); await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(sidebar()).toBe("");
  // A subsequent transcript refresh must not mark the failed list as verified.
  await write("A follow-up");
  await submitTwice();
  expect(sidebar()).toBe("");
  expect(editor().value).toBe("A follow-up");
});

it.each(["home", "conversation"] as const)("masks a cached %s until its owner is reverified and retains live edits", async page => {
  rows.push({ id: "private", sender: "user", content: "Private transcript", requestId: "question" });
  history = () => Response.json({
    chats: [{ id: params.chatId, conversationName: "Private title", modifiedAt: timestamp }],
  }, { headers: { "x-parrot-guest-scope": guest } });
  await visit(page);
  expect(container.textContent).toContain("Private title");
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("quota"); });
  await write(longQuestion);
  const expectHidden = () => {
    expect(container.textContent).not.toContain("Private");
    expect(container.querySelector("textarea")?.value || "").toBe("");
  };
  await transition("pagehide");
  expectHidden();
  const session = Promise.withResolvers<Response>();
  transport.mockImplementationOnce(() => session.promise);
  await transition("pageshow");
  expect(transport).toHaveBeenLastCalledWith("/api/auth/me", expect.anything());
  expectHidden();
  const lookup = Promise.withResolvers<void>();
  const request = transport.getMockImplementation()!;
  const endpoint = page === "home" ? "/api/user-chats" : `/api/web/chats/${params.chatId}`;
  transport.mockImplementation(async (url, options) => {
    if (url === endpoint) await lookup.promise;
    return request(url, options);
  });
  await act(async () => { session.resolve(Response.json({ authenticated: false })); });
  expect(container.querySelector("textarea")?.value || "").toBe("");
  expect(container.textContent).not.toContain("Private transcript");
  await act(async () => { lookup.resolve(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor().value).toBe(longQuestion);
  });
  expect(container.textContent).toContain("Keep this tab open");

  await transition("pagehide");
  guest = "guest-two";
  history = () => Response.json({ chats: [] }, { headers: user ? {} : { "x-parrot-guest-scope": guest } });
  if (page === "conversation") {
    user = "account-two";
    transport.mockImplementation(async (url, options) =>
      url === endpoint ? new Response(null, { status: 403 }) : request(url, options));
  }
  await transition("pageshow");
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    if (page === "conversation") expect(container.textContent).toContain("do not have access");
    else expect(editor().disabled).toBe(false);
  });
  expectHidden();
});

it.each(["home", "conversation"] as const)("preserves unsaved %s account edits through a failed auth check on Back", async page => {
  user = "account";
  await visit(page);
  await write("Last saved draft");
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("quota"); });
  await write(longQuestion);
  await transition("pagehide");
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await transition("pageshow");
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("couldn’t verify");
  await recheckSession();
  expect(editor().value).toBe(longQuestion);
});

it.each(["Newer document edit", ""])("respects a newer same-tab draft on Back (%s)", async latest => {
  await visit();
  await write("Pending question");
  await submitTwice();
  const [key] = Object.keys(window.sessionStorage);
  const { attempt } = JSON.parse(window.sessionStorage.getItem(key)!);
  await transition("pagehide");
  if (latest) window.sessionStorage.setItem(key, JSON.stringify({ text: latest }));
  else window.sessionStorage.removeItem(key);
  rows.push({ id: "saved", sender: "user", content: attempt.text, requestId: attempt.requestId });
  await transition("pageshow");
  expect(editor().value).toBe(latest);
  expect(window.sessionStorage.getItem(key)).toBe(latest ? JSON.stringify({ text: latest }) : null);
});

it("returns to normal session lookup when leaving a masked chat without retrying", async () => {
  user = "account";
  await visit("home");
  await transition("pagehide");
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await transition("pageshow");
  expect(button("Check again")).toBeDefined();
  transport.mockClear();
  await act(async () => { root.render(null); });
  expect(transport).toHaveBeenCalledExactlyOnceWith("/api/auth/me", expect.anything());
});

it.each(["follow-up", "edit"])("masks a guest %s rejected after transfer until account verification succeeds", async action => {
  rows.push({ id: "first", sender: "user", content: "First question", requestId: "first" });
  await visit();
  await write("Guest only");
  user = "account-two";
  const session = Promise.withResolvers<Response>();
  transport.mockResolvedValueOnce(new Response(null, { status: 412 }))
    .mockImplementationOnce(() => session.promise);
  if (action === "edit") await act(async () => { button("Branch test chat")!.click(); });
  else await submitTwice();
  const posts = transport.mock.calls.filter(([, options]) => options?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(new Headers(posts[0][1]?.headers).get("x-parrot-draft-scope")).toBe("guest-one");
  expect(transport).toHaveBeenLastCalledWith("/api/auth/me", expect.anything());
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toContain("First question");
  await act(async () => { session.resolve(new Response(null, { status: 503 })); });
  expect(container.querySelector("textarea")).toBeNull();
  await recheckSession();
  expect(editor().value).toBe("");
  expect(transport.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  expect(router.push).not.toHaveBeenCalled();
});

it.each([true, false])("suspends the transcript and draft when history confirms a changed owner (account %s)", async account => {
  user = account ? "first" : null;
  const client = newClient();
  rows = [{ id: "first", sender: "user", content: "Previous reader", requestId: "question" }];
  await visit("conversation", client);
  await write("Previous draft");
  const session = Promise.withResolvers<Response>();
  const request = transport.getMockImplementation()!;
  transport.mockImplementation((url, options) => url === "/api/auth/me" ? session.promise : request(url, options));
  if (account) transport.mockResolvedValueOnce(new Response(null, { status: 412 }));
  guest = "guest-two";
  user = account ? "second" : null;
  rows = [];
  await act(async () => { await client.invalidateQueries({ queryKey: ["chat-list"] }); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor()).toBeNull();
    expect(container.textContent).not.toContain("Previous reader");
  });
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/me")).toHaveLength(2);
  await act(async () => { session.resolve(Response.json({ authenticated: account, user: user && { $id: user } })); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor()?.disabled).toBe(false);
  });
  expect(editor().value).toBe("");
  expect(container.textContent).not.toContain("Previous reader");
});

it.each([false, true])("reverifies a guest composer when a background transcript now belongs to an account (prior mismatch %s)", async mismatch => {
  let reads = 0;
  if (mismatch) history = () => ++reads === 1
    ? Response.json({ chats: [] }, { headers: { "x-parrot-guest-scope": "other" } })
    : new Response(null, { status: 503 });
  await visit();
  if (mismatch) await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(reads).toBe(2);
    expect(editor()?.disabled).toBe(false);
  });
  await write("Question during transfer");
  user = "account-two";
  const session = Promise.withResolvers<Response>();
  const request = transport.getMockImplementation()!;
  transport.mockImplementation((url, options) =>
    url === "/api/auth/me" ? session.promise : request(url, options));
  await submitTwice();
  expect(container.querySelector("textarea")).toBeNull();
  await act(async () => { session.resolve(Response.json({ authenticated: true, user: { $id: user } })); });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(false);
  expect(transport.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
});

it.each(["same", "new guest", "missing source"])("restores a rejected edit only for its verified source (%s)", async owner => {
  rows.push({ id: "first", sender: "user", content: "First question", requestId: "first" });
  await visit();
  if (owner === "new guest") guest = "guest-two";
  if (owner === "missing source") rows = [];
  transport.mockResolvedValueOnce(new Response(null, { status: 412 }));
  await act(async () => { button("Branch test chat")!.click(); });
  expect(container.querySelector("output")?.textContent).toBe(owner === "same" ? "  Edited\n" : undefined);
  expect(router.push).not.toHaveBeenCalled();
});

it("bounds automatic owner checks and retries session verification on explicit request", async () => {
  const request = transport.getMockImplementation()!;
  let sessions = 0;
  user = "account-two";
  transport.mockImplementation(async (url, options) => {
    if (url === "/api/auth/me" && ++sessions <= 2) return Response.json({ authenticated: false });
    return request(url, options);
  });
  await visit();
  expect(sessions).toBe(2);
  expect(editor()).toBeNull();
  await recheckSession();
  expect(sessions).toBe(3);
  expect(editor().disabled).toBe(false);
  expect(transport.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(0);
});

it("ignores both late branches after closing and submitting a second edit before Back", async () => {
  await visit();
  const branch = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  transport.mockImplementationOnce(() => branch.promise).mockImplementationOnce(() => second.promise);
  await act(async () => { button("Branch test chat")!.click(); });
  await act(async () => { button("Branch test chat")!.click(); });
  await transition("pagehide");
  guest = "guest-two";
  await transition("pageshow");
  await act(async () => {
    branch.resolve(Response.json({ chatId: "old-chat", title: "Old branch", editedMessageId: "edited" }));
    second.resolve(Response.json({ chatId: "second-chat", title: "Old branch 2", editedMessageId: "edited-2" }));
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  expect(router.push).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("Old branch");
});

it.each(["home", "conversation"] as const)("preserves a newer short edit on Back if a pending %s send exceeded quota", async page => {
  await visit(page);
  await write("Older stored text");
  const [key] = Object.keys(window.sessionStorage);
  const quota = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem")
    .mockImplementation(() => { throw new Error("quota"); });
  await write(longQuestion);
  const held = Promise.withResolvers<Response>();
  let requestId: string | undefined;
  const hold = (body: CreateChatRequest | SendChatMessageRequest) => {
    requestId = body.requestId;
    return held.promise;
  };
  create = hold;
  send = hold;
  await submitTwice();
  expect(requestId).toBeTruthy();
  await transition("pagehide");
  quota.mockRestore();
  window.sessionStorage.setItem(key, JSON.stringify({ text: "New edit" }));
  rows.push({ id: "accepted", sender: "user", requestId, content: longQuestion.trim() });
  await act(async () => { held.reject(new TypeError("Response lost")); });
  await transition("pageshow");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(editor().value).toBe("New edit");
  expect(window.sessionStorage.getItem(key)).toBe(JSON.stringify({ text: "New edit" }));
  if (page === "home") expect(router.push).toHaveBeenCalledOnce();
});

it.each([null, "account-one"].flatMap(account =>
  ["current", "back", "late", "other chat", "other reader", "failed", "missing", "mismatched"].map(scenario => ({ account, scenario })),
))("delivers a deletion only to the matching open chat ($account, $scenario)", async ({ account, scenario }) => {
  const client = newClient();
  user = account;
  params.chatId = "private";
  const deletion = Promise.withResolvers<Response>();
  const transcript = Promise.withResolvers<void>();
  const original = transport.getMockImplementation()!;
  transport.mockImplementation(async (url, options) => {
    if (options?.method === "DELETE") return deletion.promise;
    const response = await original(url, options);
    if (scenario === "late" && url === "/api/web/chats/private") await transcript.promise;
    return response;
  });
  await visit(scenario === "current" ? "conversation" : "home", client);
  await act(async () => { button("Delete test chat")!.click(); });
  await vi.waitFor(() => expect(client.isMutating()).toBe(1));
  if (scenario === "other chat") params.chatId = "other";
  if (scenario === "other reader") {
    if (user) user = "account-two";
    else guest = "guest-two";
  }
  if (scenario === "late") {
    rows.push({ id: "initial", sender: "user", content: "A saved question", requestId: "prior" });
    search.set("autoSendMessageId", "initial");
    history = () => new Response(null, { status: 503 });
  }
  if (scenario !== "current") await navigate("conversation", client);
  if (scenario === "late") {
    await vi.waitFor(() => expect(transport.mock.calls.some(([url]) => url === "/api/web/chats/private")).toBe(true));
  } else {
    await write("A draft in the open chat");
  }
  await act(async () => {
    deletion.resolve(scenario === "failed" ? new Response(null, { status: 503 })
      : Response.json({ success: true, chatId: scenario === "missing" ? undefined : scenario === "mismatched" ? "other" : "private" }));
  });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(client.isMutating()).toBe(0);
  });
  await act(async () => { transcript.resolve(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  if (["current", "back", "late"].includes(scenario)) {
    expect(router.push).toHaveBeenCalledExactlyOnceWith("/");
    expect(container.querySelector('main > p[role="status"]')?.textContent).toBe("Conversation deleted.");
    expect(container.querySelector("textarea")).toBeNull();
    expect(transport.mock.calls.some(([url]) => String(url).endsWith("/messages"))).toBe(false);
  } else {
    expect(router.push).not.toHaveBeenCalled();
    expect(editor().value).toBe("A draft in the open chat");
  }
});

it.each([403, 404])("masks the transferred guest transcript and draft on a %i even when History is down", async status => {
  params.chatId = "private";
  rows = [{ id: "initial", sender: "user", content: "Guest question", requestId: "prior" }];
  history = () => Response.json({
    chats: [{ id: "private", conversationName: "Guest title", modifiedAt: timestamp }],
  }, { headers: { "x-parrot-guest-scope": guest } });
  await visit();
  await write("Unsaved guest draft");
  expect(container.textContent).toContain("Guest question");
  const session = Promise.withResolvers<Response>();
  const original = transport.getMockImplementation()!;
  transport.mockClear();
  transport.mockImplementation(async (url, options) => {
    if (options?.method === "DELETE") return Response.json({ error: status === 403 ? "Forbidden" : "Chat not found" }, { status });
    if (url === "/api/auth/me") return session.promise;
    return original(url, options);
  });
  user = "signed-in";
  rows = [];
  history = () => new Response(null, { status: 503 });
  await act(async () => { button("Delete test chat")!.click(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(transport.mock.calls.length).toBeGreaterThan(1);
  });
  expect(transport.mock.calls[1][0]).toBe("/api/auth/me");
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).not.toMatch(/Guest question|Guest title/);
  await act(async () => { session.resolve(Response.json({ authenticated: true, user: { $id: user } })); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(button("Retry history")).toBeDefined();
    expect(editor().disabled).toBe(false);
  });
  expect(editor().value).toBe("");
  expect(container.textContent).not.toMatch(/Guest question|Guest title/);
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/me")).toHaveLength(1);
  expect(transport.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(1);
});

it("ignores an old guest’s late deletion failure after returning under a new cookie", async () => {
  const client = newClient();
  history = () => Response.json({
    chats: [{ id: "private", conversationName: "Previous title", modifiedAt: timestamp }],
  }, { headers: { "x-parrot-guest-scope": guest } });
  await visit("home", client);
  const deletion = Promise.withResolvers<Response>();
  transport.mockImplementationOnce(() => deletion.promise);
  await act(async () => { button("Delete test chat")!.click(); });
  await transition("pagehide");
  guest = "guest-two";
  history = () => Response.json({ chats: [] }, { headers: { "x-parrot-guest-scope": guest } });
  await transition("pageshow");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  await write("Second guest draft");
  const writes: string[] = [];
  const unsubscribe = client.getQueryCache().subscribe(event => {
    if (event.type === "updated") writes.push(JSON.stringify(event.query.state.data));
  });
  await act(async () => { deletion.resolve(new Response(null, { status: 403 })); });
  unsubscribe();
  expect(writes.join(" ")).not.toContain("Previous title");
  expect(editor().value).toBe("Second guest draft");
});

it.each([true, false])("keeps later edits while creating a chat through a same-guest refetch (storage available %s)", async available => {
  const client = newClient();
  let finish!: () => void;
  create = body => new Promise(resolve => {
    finish = () => resolve(Response.json({
      chatId: body.clientChatId, requestId: body.requestId, messageId: "initial",
    }));
  });
  await visit("home", client);
  if (!available) vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem")
    .mockImplementation(() => { throw new Error("quota"); });
  await write("First question");
  await submitTwice();
  await write("Next draft");
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["chat-list"] });
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  await act(async () => { finish(); });
  if (available) expect(router.push).toHaveBeenCalledOnce();
  else {
    expect(router.push).not.toHaveBeenCalled();
    const link = container.querySelector("a")!;
    expect(link.target).toBe("_blank");
    expect(link.getAttribute("href")).toMatch(/^\/[\da-f-]+\?autoSendMessageId=initial$/);
    expect(container.textContent).toContain("Keep this tab open");
  }
  expect(editor().value).toBe("Next draft");
});

it.each([true, false])("rechecks a changed session before allowing a fresh creation (initial account %s)", async signedIn => {
  user = signedIn ? "account-one" : null;
  history = () => Response.json({
    chats: [{ id: "old", conversationName: "Old title", modifiedAt: timestamp }],
  }, { headers: user ? {} : { "x-parrot-guest-scope": guest } });
  await visit("home");
  // The query can finish before React renders the history for the first account.
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain("Old title");
  });
  await write("Private question");
  user = signedIn ? null : "account-two";
  let verify!: () => void;
  create = () => {
    transport.mockImplementationOnce(() => new Promise(resolve => {
      verify = () => resolve(Response.json({ authenticated: Boolean(user), user: user && { $id: user } }));
    }));
    return new Response(null, { status: 412 });
  };
  await submitTwice();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(verify).toBeDefined();
  });
  const posts = transport.mock.calls.filter(([url]) => url === "/api/web/chats");
  expect(posts).toHaveLength(1);
  const scope = new Headers(posts[0][1]?.headers).get("x-parrot-draft-scope");
  if (signedIn) expect(scope).toMatch(/^[a-f0-9]{64}$/);
  else expect(scope).toBe("guest-one");
  expect(container.textContent).not.toContain("Old title");
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  history = () => Response.json({ chats: [] }, { headers: user ? {} : { "x-parrot-guest-scope": guest } });
  await act(async () => { verify(); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(false);
});

it.each([true, false])("allows History to recheck a blocked creation without posting again (same guest %s)", async same => {
  await visit("home");
  await write(longQuestion);
  if (!same) guest = "guest-two";
  create = () => new Response(null, { status: 412 });
  await submitTwice();
  await vi.waitFor(() => expect(button("Check again")).toBeDefined());
  expect(editor().disabled).toBe(true);
  expect(button("Retry history")).toBeDefined();
  await act(async () => { button("Retry history")!.click(); });
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(editor().disabled).toBe(false);
  });
  expect(editor().value).toBe(same ? longQuestion : "");
  expect(button("Retry history")).toBeUndefined();
  expect(transport.mock.calls.filter(([url]) => url === "/api/web/chats")).toHaveLength(1);
});

it.each([true, false])("keeps a rejected creation masked through an unavailable session check (same guest %s)", async same => {
  await visit("home");
  await write(longQuestion);
  create = () => {
    transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
    return new Response(null, { status: 412 });
  };
  await submitTwice();
  await vi.waitFor(() => expect(button("Check again")).toBeDefined());
  const session = transport.mock.calls.filter(([url]) => url === "/api/auth/me").at(-1);
  expect(session?.[1]?.signal).toBeInstanceOf(AbortSignal);
  expect(container.querySelector("textarea")).toBeNull();
  if (!same) guest = "guest-two";
  await recheckSession();
  expect(editor().value).toBe(same ? longQuestion : "");
  expect(transport.mock.calls.filter(([url]) => url === "/api/web/chats")).toHaveLength(1);
});

it.each([true, false])("binds a 412 recovery to the verified guest (same guest %s)", async same => {
  await visit("home");
  await write(longQuestion);
  if (!same) guest = "guest-two";
  create = () => new Response(null, { status: 412 });
  await submitTwice();
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  await recheckSession();
  expect(editor().value).toBe(same ? longQuestion : "");
});

it.each([true, false])("recovers a live draft after guest verification fails only for the same guest (%s)", async sameGuest => {
  const client = newClient();
  await visit("home", client);
  await write("Older saved draft");
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("quota"); });
  await write(longQuestion);
  expect(container.textContent).toContain("Keep this tab open");
  transport.mockRejectedValueOnce(new TypeError("Offline"));
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["chat-list"] });
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  expect(editor().value).toBe("");
  expect(editor().disabled).toBe(true);
  expect(container.textContent).not.toContain("Keep this tab open");
  if (!sameGuest) guest = "guest-two";
  await recheckSession();
  expect(editor().value).toBe(sameGuest ? longQuestion : "");
  expect(container.textContent?.includes("Keep this tab open")).toBe(sameGuest);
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
  const [draft] = Object.keys(window.sessionStorage);
  const saved = window.sessionStorage.getItem(draft);
  expect(saved).toContain("Private draft");
  const request = transport.getMockImplementation()!;
  transport.mockClear().mockImplementation(async (url, init) => {
    if (url === "/api/auth/logout") throw new TypeError("Dropped logout response");
    return request(url, init);
  });
  if (!signedIn) user = null;
  await act(async () => button("Sign out")!.click());
  expect(transport.mock.calls.filter(([url]) => String(url).startsWith("/api/auth/"))).toEqual([
    ["/api/auth/logout", expect.objectContaining({ method: "POST" })],
    ["/api/auth/me", expect.objectContaining({ cache: "no-store" })],
  ]);
  if (signedIn) {
    expect(broadcast).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain(chatLogoutCookie);
    expect(window.sessionStorage.getItem(draft)).toBe(saved);
  } else {
    expect(broadcast).toHaveBeenCalledWith(chatLogoutKey, expect.any(String));
    expect(document.cookie).toContain(`${chatLogoutCookie}=${broadcast.mock.calls[0][1]}`);
    expect(Object.keys(window.sessionStorage)).toHaveLength(0);
  }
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

it.each([[400, 1], [404, 5]])("offers a route back to chat for a %i after the expected attempts", async (status, attempts) => {
  const original = transport.getMockImplementation()!;
  const path = `/api/web/chats/${params.chatId}`;
  transport.mockImplementation(async (url, options) =>
    url === path ? new Response(null, { status }) : original(url, options));
  await visit();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(button("Try again")).toBeDefined();
  }, { timeout: 4500 });
  expect(transport.mock.calls.filter(([url]) => url === path)).toHaveLength(attempts);
  expect(container.textContent).toContain("We couldn’t find this page.");
  expect(container.querySelector('[role="alert"] a[href="/"]')?.textContent).toBe("Back to chat");
  transport.mockImplementation(original);
  await act(async () => { button("Try again")!.click(); });
  expect(container.textContent).not.toContain("We couldn’t find this page.");
  expect(editor().disabled).toBe(false);
});
