// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatShell } from "@/components/chat/chat-shell";
import { useChatList } from "@/hooks/use-chat-list";
import { recordChatContinuation } from "@/lib/chat-list";
import { accountDraftScope } from "@/lib/question-draft";

const date = "2026-12-13T00:00:00Z";
const chats = Array.from({ length: 50 }, (_, i) => ({
  id: String(i), conversationName: i < 2 ? "Psalm 23 part " + i : "Conversation " + i, modifiedAt: date,
}));
const fetchHistory = vi.fn<typeof fetch>();
const reverify = vi.fn();
const deleted = vi.fn();
let client: QueryClient;
let container: HTMLDivElement;
let root: Root;
let list: ReturnType<typeof useChatList>;

type Transcript = Parameters<typeof useChatList>[3];

function History({ user, transcript, authLoading }: { user?: string; transcript?: Transcript; authLoading: boolean }) {
  // A null transcript is the open chat "0" with its first read still pending.
  const currentChatId = transcript === null ? "0" : transcript?.id;
  const current = useChatList(user, authLoading, reverify, transcript, currentChatId);
  useEffect(() => { list = current; }, [current]);
  return (
    <ChatShell
      title={current.title} currentChatId={currentChatId} chats={current.chats} history={current.history}
      onDelete={async (chatId, version) => { await current.deleteChat.mutateAsync({ chatId, version }); }}
      onDeleted={deleted}
      onRename={async (chatId, conversationName, version) => { await current.renameChat.mutateAsync({ chatId, conversationName, version }); }}
    ><textarea aria-label="Question" /></ChatShell>
  );
}

const input = () => document.querySelector<HTMLInputElement>('[data-sidebar="input"]')!;
const trigger = () => container.querySelector<HTMLButtonElement>('[data-sidebar="trigger"]')!;
const button = (name: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === name)!;
const links = () => document.querySelectorAll('[data-sidebar="menu-button"]');
const text = () => document.body.textContent;
const search = (value: string, field = input()) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const click = (node: HTMLElement) => act(async () => { node.focus(); node.click(); });
const render = (user: string | undefined = "reader", transcript?: Transcript, authLoading = false) => act(async () => {
  root.render(<QueryClientProvider client={client}><History user={user || undefined} transcript={transcript} authLoading={authLoading} /></QueryClientProvider>);
});
const wait = async (check: () => void) => vi.waitFor(async () => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  check();
}, { timeout: 5000 });
const error = () => new Response(null, { status: 503 });
const guest = (scope: string) => Response.json({ chats }, { headers: { "x-parrot-guest-scope": scope } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", fetchHistory);
  vi.stubGlobal("matchMedia", () => ({ addEventListener() {}, removeEventListener() {} }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  client.clear();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("keeps one New chat action and a standalone History toggle on the landing page", async () => {
  fetchHistory.mockResolvedValue(Response.json({ chats }));
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  expect(text()?.match(/New chat/g)).toHaveLength(1);
  expect(container.querySelector('a[href="/"]')?.textContent).toBe("New chat");
  expect(trigger().closest("header")).toBeNull();
  await click(trigger());
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  await click(trigger());
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
});

it("names the title search, distinguishes first load from an outage and retries the current filter", async () => {
  const first = Promise.withResolvers<Response>();
  fetchHistory.mockReturnValueOnce(first.promise).mockResolvedValueOnce(Response.json({ chats }));
  await render();
  expect(text()).toContain("Loading conversations…");
  const status = container.querySelector('[role="status"]')!;
  expect(input().labels?.[0].textContent).toBe("Search chat titles");
  await search("PSALM 23");
  await act(async () => { first.resolve(error()); });
  await wait(() => expect(text()).toContain("We couldn’t load your conversations."));
  expect(status.textContent).toBe("We couldn’t load your conversations.");
  expect(text()).not.toMatch(/No (titles|conversations)/);
  await click(button("Retry"));
  await wait(() => expect(links()).toHaveLength(2));
  expect(input().value).toBe("PSALM 23");
  expect(status.textContent).toBe("2 matching titles.");
  expect(document.activeElement).toBe(input());
  await search("part 0");
  expect(status.textContent).toBe("1 matching title.");
  await search("still waters");
  expect(status.textContent).toBe("No titles match your search.");
  await click(button("Clear search"));
  expect(input().value).toBe("");
  expect(document.activeElement).toBe(input());
  expect(links()).toHaveLength(50);
  expect(status.textContent).toBe("50 conversations.");
  expect(fetchHistory).toHaveBeenCalledTimes(2);
});

it.each([false, true])("never substitutes an open transcript for a missing list (upsert after failure %s)", async after => {
  const first = Promise.withResolvers<Response>();
  fetchHistory.mockReturnValueOnce(first.promise);
  await render();
  if (!after) list.upsertChat(chats[0]);
  first.resolve(error());
  await wait(() => expect(text()).toContain("We couldn’t load your conversations."));
  if (after) list.upsertChat(chats[0]);
  await wait(() => expect(list.chats).toEqual([]));
  expect(text()).toContain("We couldn’t load your conversations.");
});

it("uses the empty state only for a valid list and distinguishes a failed refresh of zero rows", async () => {
  fetchHistory.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ chats: [] }))
    .mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(button("Retry")).toBeTruthy());
  await click(button("Retry"));
  await wait(() => expect(text()).toContain("No conversations yet. Start a chat to see it here."));
  await search("Psalm 23");
  expect(text()).not.toContain("No titles match");
  await act(async () => { await list.refetch(); });
  await wait(() => expect(text()).toContain("We couldn’t refresh your conversations."));
  expect(text()).not.toMatch(/No (titles|conversations)/);
});

it("announces title matches alongside the warning while a saved list refreshes or fails", async () => {
  const refresh = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats })).mockReturnValueOnce(refresh.promise);
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  const status = container.querySelector('[role="status"]')!;
  await act(async () => { void list.refetch(); });
  await wait(() => expect(list.history.status).toBe("refreshing"));
  await search("psalm");
  expect(status.textContent).toBe("Refreshing saved results… 2 matching titles.");
  await search("part 1");
  expect(status.textContent).toBe("Refreshing saved results… 1 matching title.");
  await act(async () => { refresh.resolve(error()); });
  await wait(() => expect(list.history.status).toBe("stale"));
  const warning = "Showing saved results. We couldn’t refresh your conversations. ";
  expect(status.textContent).toBe(warning + "1 matching title.");
  await search("psalm");
  expect(status.textContent).toBe(warning + "2 matching titles.");
  await search("no matches");
  expect(status.textContent).toBe(warning + "No titles match your search.");
  await click(button("Clear search"));
  expect(status.textContent).toBe(warning + "50 conversations.");
  expect(button("Retry")).toBeTruthy();
});

it("marks the last good signed-in list after a failed refresh, including after transcript and delete updates", async () => {
  const refresh = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats })).mockResolvedValueOnce(error())
    .mockResolvedValueOnce(Response.json({ success: true, chatId: "0" })).mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce(Response.json({ chats: chats.slice(1) }));
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  await search("psalm");
  await click(trigger());
  // A fresh signed-in list needs no additional request. Age it before opening.
  const key = ["chat-list", "account:reader"];
  await act(async () => {
    client.setQueryData(key, client.getQueryData(key), { updatedAt: Date.now() - 11 * 60_000 });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await click(trigger());
  await wait(() => expect(text()).toContain("Showing saved results. We couldn’t refresh your conversations."));
  expect(links()).toHaveLength(2);
  await act(async () => {
    list.upsertChat(chats[1]);
    await list.deleteChat.mutateAsync({ chatId: "0", version: date });
  });
  // The receipt removes the row before the next history read settles.
  await wait(() => expect(text()).toContain("Refreshing saved results…"));
  expect(links()).toHaveLength(1);
  await act(async () => { refresh.resolve(error()); });
  await wait(() => expect(text()).toContain("Showing saved results. We couldn’t refresh your conversations."));
  expect(links()).toHaveLength(1);
  await click(button("Retry"));
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(text()).not.toContain("Showing saved results.");
  expect(links()).toHaveLength(1);
  expect(input().value).toBe("psalm");
});

it("reports offline instead of pausing forever and retries after reconnect", async () => {
  onlineManager.setOnline(false);
  fetchHistory.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValueOnce(Response.json({ chats }));
  await render();
  await wait(() => expect(button("Retry")).toBeTruthy());
  await act(async () => { onlineManager.setOnline(true); });
  await wait(() => expect(links()).toHaveLength(50));
});

it.each([true, false])("masks both guest titles and search until the same guest is confirmed (restored %s)", async restored => {
  const pending = Promise.withResolvers<Response>();
  const retry = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(guest("one"));
  await render("");
  await wait(() => expect(links()).toHaveLength(50));
  await search("psalm");
  if (restored) {
    await act(async () => { root.render(null); });
    fetchHistory.mockResolvedValueOnce(guest("one"));
    await render("", { ...chats[0], guestScope: "one" });
    await wait(() => expect(links()).toHaveLength(2));
  }
  fetchHistory.mockReturnValueOnce(pending.promise).mockReturnValueOnce(retry.promise).mockResolvedValueOnce(guest("two"));
  await act(async () => { void list.refetch(); });
  await wait(() => expect(list.history.status).toBe("loading"));
  expect(input().value).toBe("");
  expect(button("Clear search")).toBeUndefined();
  pending.resolve(error());
  await wait(() => expect(button("Retry")).toBeTruthy());
  expect(input().value).toBe("");
  expect(links()).toHaveLength(0);
  expect(text()).not.toContain("Showing saved results");
  await click(button("Retry"));
  await wait(() => expect(list.history.status).toBe("loading"));
  expect(input().value).toBe("");
  retry.resolve(guest("one"));
  await wait(() => expect(links()).toHaveLength(2));
  expect(input().value).toBe("psalm");
  await act(async () => { await list.refetch(); });
  await wait(() => expect(reverify).toHaveBeenCalledOnce());
  expect(input().value).toBe("");
});

it.each([
  { navigate: false, clear: false }, { navigate: false, clear: true },
  { navigate: true, clear: false }, { navigate: true, clear: true },
])("keeps new guest edits local until verified (navigate $navigate, clear $clear)", async ({ navigate, clear }) => {
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(error()).mockResolvedValueOnce(guest("one"));
  await render("", { ...chats[0], guestScope: "one" });
  await wait(() => expect(links()).toHaveLength(50));
  await search("psalm");
  await act(async () => { await list.refetch(); });
  await wait(() => expect(button("Retry")).toBeTruthy());
  expect(input().value).toBe("");
  await search("part 0");
  if (clear) await click(button("Clear search"));
  if (navigate) {
    await act(async () => { root.render(null); });
    await render("");
  } else {
    await click(button("Retry"));
  }
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(input().value).toBe(clear || navigate ? "" : "part 0");
  expect(links()).toHaveLength(clear || navigate ? 50 : 1);
});

it("masks a guest rename during an outage and retires late notices after a guest change", async () => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(error())
    .mockResolvedValueOnce(guest("one")).mockReturnValueOnce(pending.promise)
    .mockImplementation(async () => Response.json({ chats: [] }, { headers: { "x-parrot-guest-scope": "two" } }));
  await render("");
  await wait(() => expect(links()).toHaveLength(50));
  await search("psalm");
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  const rename = () => document.querySelector<HTMLInputElement>('[aria-label="Conversation name"]');
  await click(document.querySelector<HTMLElement>('[role="menuitem"]')!);
  await search("Dinner prayers", rename()!);
  await act(async () => {
    rename()!.dispatchEvent(new KeyboardEvent("keydown", { key: "b", metaKey: true, bubbles: true, cancelable: true }));
  });
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  const dialog = rename()!.closest('[role="dialog"]')!;
  expect(dialog.textContent).not.toContain("History loaded.");
  await act(async () => { button("Rename").focus(); });
  await act(async () => { await list.refetch(); });
  await wait(() => expect(rename()?.value).toBe(""));
  expect(rename()?.readOnly).toBe(true);
  expect(document.activeElement).toBe(button("Cancel"));
  await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(node => node.textContent === "Retry")!);
  await wait(() => expect(rename()?.value).toBe("Dinner prayers"));
  expect(dialog.querySelector('[role="status"]')?.textContent).toBe("History loaded.");
  expect(document.activeElement).toBe(button("Cancel"));
  expect(input().value).toBe("psalm");
  await click(button("Rename"));
  await wait(() => expect(list.renameChat.isPending).toBe(true));
  await act(async () => { await list.refetch(); });
  await wait(() => expect(rename()).toBeNull());
  expect(input().value).toBe("");
  await act(async () => { pending.resolve(Response.json({ chat: { ...chats[0], conversationName: "Dinner prayers" } })); });
  await wait(() => expect(list.renameChat.isSuccess).toBe(true));
  expect(text()).not.toContain("Dinner prayers");
  expect(text()).not.toContain("Conversation renamed.");
});

it.each(["title", "actions", "menu", "clear", "composer"] as const)("keeps keyboard focus during guest refresh from %s", async from => {
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(error());
  await render("");
  await wait(() => expect(links()).toHaveLength(50));
  await search("psalm");
  const focused = {
    title: links()[0] as HTMLElement,
    actions: document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!,
    clear: button("Clear search"),
    composer: container.querySelector("textarea")!,
  };
  if (from === "menu") {
    await act(async () => {
      focused.actions.focus();
      focused.actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => { document.querySelector<HTMLElement>('[role="menuitem"]')!.focus(); });
  } else {
    await act(async () => { focused[from].focus(); });
  }
  await act(async () => { await list.refetch(); });
  await wait(() => expect(button("Retry")).toBeTruthy());
  await wait(() => expect(document.activeElement).toBe(from === "composer" ? focused.composer : input()));
});

it("rechecks the session instead of mixing titles from a different owner", async () => {
  fetchHistory.mockResolvedValueOnce(Response.json({ chats }))
    .mockResolvedValueOnce(new Response(null, { status: 412 })).mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  expect(new Headers(fetchHistory.mock.calls[0][1]?.headers).has("x-parrot-draft-scope")).toBe(true);
  await act(async () => { await list.refetch(); });
  await wait(() => expect(button("Retry")).toBeTruthy());
  expect(links()).toHaveLength(0);
  await act(async () => { await client.invalidateQueries({ queryKey: ["chat-list"] }); });
  expect(links()).toHaveLength(0);
  expect(fetchHistory).toHaveBeenCalledTimes(2);
  expect(reverify).toHaveBeenCalledOnce();
});

it.each([true, false])("supersedes an older empty read after a saved new chat (warm %s)", async warm => {
  const older = Promise.withResolvers<Response>();
  if (warm) fetchHistory.mockResolvedValueOnce(Response.json({ chats: [] }));
  fetchHistory.mockReturnValueOnce(older.promise).mockResolvedValueOnce(Response.json({ chats: [chats[0]] }));
  await render();
  if (warm) {
    await wait(() => expect(text()).toContain("No conversations yet"));
    await act(async () => { void list.refetch(); });
  }
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(warm ? 2 : 1));
  await act(async () => {
    list.upsertChat({ id: "0", conversationName: chats[0].conversationName });
    older.resolve(Response.json({ chats: [] }));
  });
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(links()).toHaveLength(1);
  expect(text()).not.toContain("No conversations yet");
});

it.each(["PATCH", "DELETE"].flatMap(method => ["one", "two"].flatMap(owner =>
  [true, false].map(pending => ({ method, owner, pending })),
)))("rechecks the same guest after Back during $method (guest $owner, new lookup pending $pending)", async ({ method, owner, pending }) => {
  const write = Promise.withResolvers<Response>();
  const lookup = Promise.withResolvers<Response>();
  const renamed = { ...chats[0], conversationName: "Updated", modifiedAt: "2026-12-14T00:00:00Z" };
  const rows = method === "PATCH" ? [renamed] : [];
  const previous = [owner === "two" ? chats[1] : chats[0]];
  const history = (scope: string, chats: typeof rows) =>
    Response.json({ chats }, { headers: { "x-parrot-guest-scope": scope } });
  fetchHistory.mockResolvedValueOnce(history("one", [chats[0]])).mockReturnValueOnce(write.promise)
    .mockReturnValueOnce(lookup.promise).mockResolvedValueOnce(history(owner, owner === "one" ? rows : previous));
  await render("");
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[method === "PATCH" ? 0 : 1]);
  if (method === "PATCH") await search(renamed.conversationName, document.querySelector<HTMLInputElement>('[aria-label="Conversation name"]')!);
  await click(button(method === "PATCH" ? "Rename" : "Delete"));
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => { root.render(null); });
  await render("");
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(3));
  if (!pending) {
    lookup.resolve(history(owner, previous));
    await wait(() => expect(list.history.status).toBe("ready"));
  }
  await act(async () => {
    write.resolve(Response.json(method === "PATCH" ? { chat: renamed } : { success: true, chatId: "0" }));
  });
  await wait(() => expect(client.isMutating()).toBe(0));
  if (pending) lookup.resolve(history(owner, previous));
  await wait(() => {
    expect(list.history.status).toBe("ready");
    expect(fetchHistory).toHaveBeenCalledTimes(owner === "one" || pending ? 4 : 3);
    expect(list.chats).toEqual(owner === "one" ? rows : previous);
  });
  expect(deleted).not.toHaveBeenCalled();
});

it.each(["open", "held", "newer transcript", "other chat", "other guest", "newer rename"])(
  "uses a confirmed guest rename only for its open transcript after Back with History down (%s)", async scenario => {
    const write = Promise.withResolvers<Response>();
    const renamed = { ...chats[0], conversationName: "Updated", modifiedAt: "2026-12-14T00:00:00Z" };
    const newest = { ...chats[0], conversationName: "Latest", modifiedAt: "2026-12-15T00:00:00Z" };
    const scope = scenario === "other guest" ? "two" : "one";
    const row = scenario === "other chat" ? chats[1] : scenario === "newer transcript" ? newest : chats[0];
    const transcript = { ...row, guestScope: scope };
    fetchHistory.mockResolvedValueOnce(guest("one")).mockReturnValueOnce(write.promise).mockResolvedValueOnce(guest(scope));
    await render("");
    await wait(() => expect(list.history.status).toBe("ready"));
    await act(async () => { list.renameChat.mutate({ chatId: "0", version: date, conversationName: renamed.conversationName }); });
    await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await act(async () => { root.render(null); });
    await render("", scenario === "held" ? null : transcript);
    await wait(() => expect(list.history.status).toBe("ready"));
    if (scenario === "newer rename") {
      fetchHistory.mockResolvedValueOnce(Response.json({ chat: newest })).mockResolvedValueOnce(error());
      await act(async () => { await list.renameChat.mutateAsync({ chatId: "0", version: date, conversationName: newest.conversationName }); });
      await wait(() => expect(list.history.status).toBe("error"));
    }
    fetchHistory.mockResolvedValueOnce(error());
    await act(async () => { write.resolve(Response.json({ chat: renamed })); });
    await wait(() => expect(client.isMutating()).toBe(0));
    if (scope === "one") {
      await wait(() => expect(list.history.status).toBe("error"));
      expect(links()).toHaveLength(0);
    } else {
      expect(list.history.status).toBe("ready");
    }
    if (scenario === "held") {
      expect(list.title).toBeUndefined();
      await render("", transcript);
    }
    const expected = scenario === "open" || scenario === "held" ? renamed : scenario === "newer rename" ? newest : row;
    expect(container.querySelector("h1")?.textContent).toBe(expected.conversationName);
  },
);

it("retains a confirmed deletion when an older rename arrives before the guest transcript", async () => {
  const rename = Promise.withResolvers<Response>();
  const previous = { ...chats[0], conversationName: "Previous", modifiedAt: "2026-12-14T00:00:00Z" };
  fetchHistory.mockResolvedValueOnce(guest("one")).mockReturnValueOnce(rename.promise)
    .mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(Response.json({ success: true, chatId: "0" }))
    .mockResolvedValueOnce(error()).mockResolvedValueOnce(error());
  await render("");
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { list.renameChat.mutate({ chatId: "0", version: date, conversationName: previous.conversationName }); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => { root.render(null); });
  await render("", null);
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { await list.deleteChat.mutateAsync({ chatId: "0", version: date }); });
  await wait(() => expect(list.history.status).toBe("error"));
  await act(async () => { rename.resolve(Response.json({ chat: previous })); });
  await wait(() => expect(client.isMutating()).toBe(0));
  await render("", { ...chats[0], guestScope: "one" });
  expect(list.deleted).toBe(true);
  expect(list.title).not.toBe(previous.conversationName);
  expect(links()).toHaveLength(0);
});

it.each(["PATCH", "DELETE"].flatMap(method => [
  { method, user: "", status: 403 }, { method, user: "", status: 404 },
  { method, user: "", status: 412 }, { method, user: "reader", status: 412 },
]))(
  "uses the displayed reader for $method and rechecks once on an owner mismatch ($status, account $user)",
  async ({ method, user, status }) => {
    fetchHistory.mockResolvedValueOnce(user ? Response.json({ chats }) : guest("one"))
      .mockResolvedValueOnce(new Response(null, { status }));
    await render(user);
    await wait(() => expect(list.history.status).toBe("ready"));
    await act(async () => {
      if (method === "PATCH") list.renameChat.mutate({ chatId: "0", version: date, conversationName: "New title" });
      else list.deleteChat.mutate({ chatId: "0", version: date });
    });
    await wait(() => expect(client.isMutating()).toBe(0));
    const request = fetchHistory.mock.calls[1][1];
    expect(request?.method).toBe(method);
    expect(new Headers(request?.headers).get("x-parrot-draft-scope")).toBe(user ? await accountDraftScope(user) : "one");
    await wait(() => expect(reverify).toHaveBeenCalledOnce());
    expect(list.ownerChanged).toBe(true);
    expect(links()).toHaveLength(0);
    expect(fetchHistory).toHaveBeenCalledTimes(2);
  },
);

it.each(["PATCH", "DELETE"])("refreshes a missing signed-in %s target without switching readers or retrying", async method => {
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chats[0]] }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ chats: [] }));
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => {
    if (method === "PATCH") list.renameChat.mutate({ chatId: "0", version: date, conversationName: "New title" });
    else list.deleteChat.mutate({ chatId: "0", version: date });
  });
  await wait(() => expect(text()).toContain("No conversations yet"));
  expect(reverify).not.toHaveBeenCalled();
  expect(list.ownerChanged).toBe(false);
  expect(fetchHistory.mock.calls.filter(([, request]) => request?.method)).toHaveLength(1);
});

it("keeps a signed-in read-only refusal local to the failed rename", async () => {
  const chat = chats[0];
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chat] }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ chats: [{ ...chat, startedViaMcp: true }] }));
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => { list.renameChat.mutate({ chatId: chat.id, version: date, conversationName: "New title" }); });
  await wait(() => expect(text()).toContain("Read-only"));
  expect(reverify).not.toHaveBeenCalled();
  expect(list.ownerChanged).toBe(false);
  expect(list.renameChat.isError).toBe(true);
  expect(fetchHistory.mock.calls.filter(([, request]) => request?.method)).toHaveLength(1);
});

it.each(["PATCH", "DELETE"].flatMap(method => [
  { method, user: "", next: "", scope: "one", pending: true },
  { method, user: "", next: "", scope: "two", pending: true },
  { method, user: "reader", next: "reader", scope: "", pending: false },
  { method, user: "reader", next: "another", scope: "", pending: false },
  { method, user: "reader", next: "reader", scope: "", pending: true },
  { method, user: "reader", next: "another", scope: "", pending: true },
]))("routes a delayed $method mismatch to the same reader (account $next, guest $scope, pending $pending)", async ({ method, user, next, scope, pending }) => {
  const write = Promise.withResolvers<Response>();
  const lookup = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(user ? Response.json({ chats }) : guest("one")).mockReturnValueOnce(write.promise)
    .mockReturnValueOnce(lookup.promise);
  await render(user);
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => {
    if (method === "PATCH") list.renameChat.mutate({ chatId: "0", version: date, conversationName: "New title" });
    else list.deleteChat.mutate({ chatId: "0", version: date });
  });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => { root.render(null); });
  await render(next, undefined, Boolean(next) && pending);
  if (!pending) {
    lookup.resolve(Response.json({ chats }));
    await wait(() => expect(list.history.status).toBe("ready"));
  }
  await act(async () => { write.resolve(new Response(null, { status: 412 })); });
  if (pending) {
    expect(reverify).not.toHaveBeenCalled();
    lookup.resolve(next ? Response.json({ chats }) : guest(scope));
    if (next) await render(next);
  }
  await wait(() => expect(list.history.status).toBe("ready"));
  const same = next === "reader" || scope === "one";
  expect(reverify).toHaveBeenCalledTimes(same ? 1 : 0);
  expect(links()).toHaveLength(same ? 0 : 50);
  expect(fetchHistory.mock.calls.filter(([, options]) => options?.method === method)).toHaveLength(1);
});

it.each(["one", "two"].flatMap(first => [false, true].map(away => ({ first, away }))))(
  "keeps each reader’s delayed rejection through navigation (first $first, away $away)", async ({ first, away }) => {
    const rename = Promise.withResolvers<Response>();
    const remove = Promise.withResolvers<Response>();
    const lookup = Promise.withResolvers<Response>();
    const mismatch = () => new Response(null, { status: 412 });
    const leave = () => act(async () => { root.render(null); });
    const second = first === "one" ? "two" : "one";
    fetchHistory.mockResolvedValueOnce(guest("one")).mockReturnValueOnce(rename.promise)
      .mockResolvedValueOnce(guest("two")).mockReturnValueOnce(remove.promise)
      .mockReturnValueOnce(lookup.promise);
    await render("");
    await wait(() => expect(list.history.status).toBe("ready"));
    await act(async () => { list.renameChat.mutate({ chatId: "0", version: date, conversationName: "Later title" }); });
    await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
    await leave();
    await render("");
    await wait(() => expect(list.history.status).toBe("ready"));
    await act(async () => { list.deleteChat.mutate({ chatId: "0", version: date }); });
    await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
    await leave();
    if (!away) await render("");
    await act(async () => { (first === "one" ? rename : remove).resolve(mismatch()); });
    await wait(() => expect(client.isMutating()).toBe(1));
    await act(async () => { (first === "one" ? remove : rename).resolve(mismatch()); });
    await wait(() => expect(client.isMutating()).toBe(0));
    expect(reverify).not.toHaveBeenCalled();
    if (away) await render("");
    await act(async () => { lookup.resolve(guest(first)); });
    await wait(() => expect(list.history.status).toBe("ready"));
    expect(reverify).toHaveBeenCalledOnce();
    expect(links()).toHaveLength(0);
    // Starting this check must not consume the other guest's rejection.
    await render("", undefined, true);
    await leave();
    fetchHistory.mockResolvedValueOnce(guest(second)).mockResolvedValueOnce(guest(first));
    await render("");
    await wait(() => expect(list.history.status).toBe("ready"));
    expect(reverify).toHaveBeenCalledTimes(2);
    expect(links()).toHaveLength(0);
    await render("", undefined, true);
    await leave();
    await render("");
    await wait(() => expect(links()).toHaveLength(50));
    expect(reverify).toHaveBeenCalledTimes(2);
    expect(fetchHistory.mock.calls.filter(([, request]) => request?.method)).toHaveLength(2);
  },
);

it.each(["reader", ""])("checks a second rejection that arrived during a prior check (account %s)", async user => {
  const rename = Promise.withResolvers<Response>();
  const remove = Promise.withResolvers<Response>();
  fetchHistory.mockImplementation(async (_url, options) => {
    if (options?.method === "PATCH") return rename.promise;
    if (options?.method === "DELETE") return remove.promise;
    return user ? Response.json({ chats }) : guest("one");
  });
  await render(user);
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { list.renameChat.mutate({ chatId: "0", version: date, conversationName: "Later title" }); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => { root.render(null); });
  await render(user);
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { list.deleteChat.mutate({ chatId: "1", version: date }); });
  await wait(() => expect(fetchHistory.mock.calls.some(([, request]) => request?.method === "DELETE")).toBe(true));
  await act(async () => { rename.resolve(new Response(null, { status: 412 })); });
  await wait(() => expect(reverify).toHaveBeenCalledOnce());
  await render(user, undefined, true);
  await act(async () => { remove.resolve(new Response(null, { status: 412 })); });
  await wait(() => expect(client.isMutating()).toBe(0));
  await render(user);
  await wait(() => expect(reverify).toHaveBeenCalledTimes(2));
  expect(links()).toHaveLength(0);
  await render(user, undefined, true);
  await render(user);
  await wait(() => expect(links()).toHaveLength(50));
  expect(reverify).toHaveBeenCalledTimes(2);
  expect(fetchHistory.mock.calls.filter(([, request]) => request?.method)).toHaveLength(2);
});

it.each(["PATCH", "DELETE"])("settles %s while offline and only repeats the list read on reconnect", async method => {
  fetchHistory.mockImplementation(async (_url, init) => {
    if (!onlineManager.isOnline()) throw new TypeError("Offline");
    return Response.json({ chats: init?.method ? [] : chats });
  });
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  onlineManager.setOnline(false);
  await act(async () => { await list.refetch(); });
  await wait(() => expect(text()).toContain("Showing saved results."));
  await act(async () => {
    if (method === "PATCH") list.renameChat.mutate({ chatId: "0", version: date, conversationName: "Another name" });
    else list.deleteChat.mutate({ chatId: "0", version: date });
  });
  await wait(() => expect(method === "PATCH" ? list.renameChat.isError : list.deleteChat.isError).toBe(true));
  await wait(() => expect(button("Retry")).toBeTruthy());
  expect(links()).toHaveLength(50);
  expect(text()).toContain("Psalm 23 part 0");
  await act(async () => { onlineManager.setOnline(true); });
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(fetchHistory.mock.calls.filter(([, options]) => options?.method === method)).toHaveLength(1);
});

it.each(["rename", "delete"])("preserves both rows when a %s fails during another title change", async action => {
  const write = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: chats.slice(0, 2) }))
    .mockReturnValueOnce(write.promise).mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(links()).toHaveLength(2));
  await act(async () => {
    if (action === "rename") list.renameChat.mutate({ chatId: "0", version: date, conversationName: "Unconfirmed" });
    else list.deleteChat.mutate({ chatId: "0", version: date });
  });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => {
    list.upsertChat({ ...chats[1], conversationName: "An updated title", modifiedAt: "2026-12-14T00:00:00Z" });
    write.resolve(error());
  });
  await wait(() => expect(text()).toContain("Showing saved results."));
  expect(text()).toContain("An updated title");
  expect(text()).toContain("Psalm 23 part 0");
  expect(text()).not.toContain("Unconfirmed");
  expect(links()).toHaveLength(2);
});

it("compares transcript dates with the confirmed rename during a refresh outage", async () => {
  const renamed = { ...chats[0], conversationName: "Dinner prayers", modifiedAt: "2026-12-14T12:00:00Z" };
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chats[0]] }))
    .mockResolvedValueOnce(Response.json({ chat: renamed })).mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => { await list.renameChat.mutateAsync({ chatId: "0", version: date, conversationName: renamed.conversationName }); });
  await search("dinner");
  await wait(() => expect(button("Retry")).toBeTruthy());
  await act(async () => { list.upsertChat(chats[0]); });
  expect(list.chats).toEqual([renamed]);
  expect(links()).toHaveLength(1);
  expect(text()).toContain("Showing saved results.");
  await act(async () => { list.upsertChat({ ...renamed, conversationName: "Breakfast", modifiedAt: "2026-12-14T12:01:00Z" }); });
  await wait(() => expect(text()).toContain("No titles match your search."));
  await click(button("Clear search"));
  expect(text()).toContain("Breakfast");
});

it.each([360, 1280])("returns focus to History on Escape at width %i", async width => {
  vi.stubGlobal("innerWidth", width);
  fetchHistory.mockImplementation(async () => Response.json({ chats }));
  await render();
  if (width < 768) await click(trigger());
  await wait(() => expect(input()).toBeTruthy());
  expect(trigger().getAttribute("aria-label")).toBe("History");
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  await act(async () => {
    input().focus();
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }));
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, keyCode: 229 }));
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true, isComposing: true }));
  });
  expect(document.activeElement).toBe(input());
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await wait(() => expect(document.activeElement).toBe(trigger()));
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  if (width >= 768) expect(input().closest("[inert]")).not.toBeNull();
});

it("keeps the composer focused on shortcut collapse while restoring History from inside the panel", async () => {
  fetchHistory.mockImplementation(async () => Response.json({ chats }));
  await render();
  const composer = container.querySelector("textarea")!;
  const toggle = (node: HTMLElement) => act(async () => {
    node.focus();
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true, cancelable: true, ctrlKey: true }));
  });
  await toggle(composer);
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(composer);
  await toggle(composer);
  await toggle(input());
  expect(document.activeElement).toBe(trigger());
});

it("focuses History on collapse even when a click does not focus the button", async () => {
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [] }));
  await render();
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { trigger().click(); });
  expect(trigger().getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger());
});

it("formats dates and filters titles when the browser reports the system locale C", async () => {
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("C");
  try {
    fetchHistory.mockResolvedValueOnce(Response.json({ chats }));
    await render();
    await wait(() => expect(links()).toHaveLength(50));
    await search("PSALM");
    expect(links()).toHaveLength(2);
    expect(links()[0].getAttribute("title")).toContain("Psalm 23 part 0 — ");
  } finally {
    language.mockRestore();
  }
});

it.each(["Rename", "Delete"].flatMap(action =>
  ["unchanged", "renamed", "removed", "newer"].map(result => ({ action, result })),
))("allows a deliberate $action retry only after rechecking the same target ($result)", async ({ action, result }) => {
  // A fast read can finish in the same millisecond as the prior lookup.
  if (result === "unchanged") vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const header = { "x-parrot-guest-scope": "one" };
  const row = chats[0];
  const next = result === "removed" ? [] : [{
    ...row,
    conversationName: result === "renamed" ? "An updated title" : row.conversationName,
    modifiedAt: result === "newer" ? "2026-12-14T00:00:00Z" : row.modifiedAt,
  }];
  const retry = Promise.withResolvers<Response>();
  const writes = () => fetchHistory.mock.calls.filter(([, options]) => !!options?.method);
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [row] }, { headers: header }))
    .mockResolvedValueOnce(error()).mockResolvedValueOnce(error()).mockReturnValueOnce(retry.promise);
  await render("");
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[action === "Rename" ? 0 : 1]);
  if (action === "Rename") await search("An updated title", document.querySelector<HTMLInputElement>('[aria-label="Conversation name"]')!);
  await click(button(action));
  await wait(() => expect(list.history.status).toBe("error"));
  const dialog = button("Cancel").closest('[role="dialog"]')!;
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm");
  expect(button(action).disabled).toBe(true);
  await click([...dialog.querySelectorAll("button")].find(node => node.textContent === "Retry")!);
  await wait(() => expect(list.history.status).toBe("loading"));
  expect(button(action).disabled).toBe(true);
  await act(async () => { retry.resolve(Response.json({ chats: next }, { headers: header })); });
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(writes()).toHaveLength(1);
  expect(button(action).disabled).toBe(result !== "unchanged");
  if (result !== "unchanged") return;
  if (action === "Rename") {
    const field = document.querySelector<HTMLInputElement>('[aria-label="Conversation name"]')!;
    await search("  ", field);
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(button(action).disabled).toBe(true);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm");
    await search("An updated title", field);
  }
  const updated = { ...row, conversationName: "An updated title", modifiedAt: "2026-12-14T00:00:00Z" };
  fetchHistory.mockResolvedValueOnce(Response.json(action === "Rename" ? { chat: updated } : { success: true, chatId: row.id }))
    .mockResolvedValueOnce(Response.json({ chats: action === "Rename" ? [updated] : [] }, { headers: header }));
  await click(button(action));
  await wait(() => expect(button("Cancel")).toBeUndefined());
  expect(writes()).toHaveLength(2);
  for (const [, options] of writes()) {
    expect(new Headers(options?.headers).get("x-parrot-chat-version")).toBe(row.modifiedAt);
  }
});

it("offers a read instead of unguarded actions until a new row has a saved version", async () => {
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [] }))
    .mockResolvedValueOnce(Response.json({ chats: [chats[0]] }));
  await render();
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => { list.upsertChat({ id: chats[0].id, conversationName: chats[0].conversationName }); });
  await wait(() => expect(links()).toHaveLength(1));
  const openMenu = () => act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await openMenu();
  const items = () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  expect(items().map(item => item.textContent)).toEqual(["Refresh history to manage this conversation"]);
  await click(items()[0]);
  await wait(() => expect(list.chats[0]?.modifiedAt).toBe(date));
  await openMenu();
  expect(items().map(item => item.textContent)).toEqual(["Rename", "Delete"]);
  expect(fetchHistory.mock.calls.filter(([, request]) => !!request?.method)).toHaveLength(0);
});

it.each(["Rename", "Delete"])("uses the original row version for a stale %s and refreshes without changing readers", async action => {
  const updated = { ...chats[0], conversationName: "Another title", modifiedAt: "2026-12-14T00:00:00Z" };
  const refreshed = () => Response.json({ chats: [updated] });
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chats[0]] }))
    .mockResolvedValueOnce(refreshed()).mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(refreshed());
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[action === "Rename" ? 0 : 1]);
  if (action === "Rename") await search("My proposed name", document.querySelector<HTMLInputElement>('[aria-label="Conversation name"]')!);
  await act(async () => { await list.refetch(); });
  await wait(() => expect(list.chats[0].conversationName).toBe(updated.conversationName));
  await click(button(action));
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
  const options = fetchHistory.mock.calls[2][1];
  expect(new Headers(options?.headers).get("x-parrot-chat-version")).toBe(date);
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(button(action).disabled).toBe(true);
  expect(reverify).not.toHaveBeenCalled();
  expect(list.chats).toEqual([updated]);
  expect(fetchHistory.mock.calls.filter(([, request]) => !!request?.method)).toHaveLength(1);
  const alert = document.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("This conversation changed.");
  expect(alert.textContent).toContain("select the updated conversation");
  expect(alert.textContent).not.toContain("couldn’t confirm");
  await click(button("Close"));
  await wait(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(document.activeElement).toBe(input());
});

it.each(["Rename", "Delete"])("keeps the rejected %s blocked through an outage and an unchanged retry", async action => {
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(error()).mockResolvedValueOnce(guest("one"));
  await render("");
  await wait(() => expect(list.history.status).toBe("ready"));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[action === "Rename" ? 0 : 1]);
  await click(button(action));
  await wait(() => expect(list.history.status).toBe("error"));
  const dialog = button(action).closest('[role="dialog"]')!;
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("This conversation changed.");
  await click([...dialog.querySelectorAll("button")].find(node => node.textContent === "Retry")!);
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(button(action).disabled).toBe(true);
  expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("select the updated conversation");
  if (action === "Rename") {
    const field = dialog.querySelector<HTMLInputElement>('[aria-label="Conversation name"]')!;
    expect(field.readOnly).toBe(true);
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  }
  await click(button("Close"));
  await wait(() => expect(document.activeElement).toBe(input()));
  expect(fetchHistory.mock.calls.filter(([, request]) => request?.method)).toHaveLength(1);
  expect(reverify).not.toHaveBeenCalled();
});

it("does not unlock a failed write on an older pending response or manual row update", async () => {
  const write = Promise.withResolvers<Response>();
  const older = Promise.withResolvers<Response>();
  const newer = Promise.withResolvers<Response>();
  const saved = () => Response.json({ chats: chats.slice(0, 2) });
  fetchHistory.mockResolvedValueOnce(saved()).mockReturnValueOnce(write.promise)
    .mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise).mockResolvedValueOnce(saved());
  await render();
  await wait(() => expect(links()).toHaveLength(2));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[1]);
  await click(button("Delete"));
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => { void list.refetch(); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(3));
  await act(async () => { write.resolve(error()); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(4));
  expect(fetchHistory.mock.calls[2][1]?.signal?.aborted).toBe(true);
  await act(async () => {
    older.resolve(saved());
    list.upsertChat({ ...chats[1], conversationName: "Another chat", modifiedAt: "2026-12-15T00:00:00Z" });
  });
  expect(button("Delete").disabled).toBe(true);
  await act(async () => { newer.resolve(error()); });
  await wait(() => expect(list.history.status).toBe("stale"));
  expect(list.history.checkedAfterFailure).toBe(false);
  expect(button("Delete").disabled).toBe(true);
  const dialog = button("Cancel").closest('[role="dialog"]')!;
  await click([...dialog.querySelectorAll("button")].find(node => node.textContent === "Retry")!);
  await wait(() => expect(button("Delete").disabled).toBe(false));
  expect(fetchHistory.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(1);
});

it.each([390, 1280])("keeps focus and failure in the dialog without announcing it again after Cancel at width %i", async width => {
  vi.stubGlobal("innerWidth", width);
  const write = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chats[0]] }))
    .mockReturnValueOnce(write.promise).mockResolvedValueOnce(Response.json({ chats: [chats[0]] }));
  await render();
  if (width < 768) await click(trigger());
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => {
    const actions = document.querySelector<HTMLElement>('[aria-label="Actions for Psalm 23 part 0"]')!;
    actions.focus();
    actions.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await click(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[1]);
  const dialog = button("Cancel").closest('[role="dialog"]')!;
  await click(button("Delete"));
  await wait(() => expect(button("Saving…")).toBeTruthy());
  expect(dialog.contains(document.activeElement)).toBe(true);
  write.resolve(error());
  await wait(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm"));
  await wait(() => expect(button("Delete").disabled).toBe(false));
  expect(fetchHistory.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(1);
  expect(dialog.contains(document.activeElement)).toBe(true);
  await click(button("Cancel"));
  await wait(() => expect(document.querySelector('[role="alert"]')).toBeNull());
  expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe("");
  expect(links()).toHaveLength(1);
});

it.each(["reader", ""])("carries a filter across chat shells for the same owner only (account %s)", async user => {
  let scope = "one";
  fetchHistory.mockImplementation(async () => user ? Response.json({ chats }) : guest(scope));
  const navigate = async (account: string) => {
    await act(async () => { root.render(null); });
    await render(account);
    await wait(() => expect(list.history.status).toBe("ready"));
  };
  await navigate(user);
  await search("Psalm");
  await navigate(user);
  expect(input().value).toBe("Psalm");
  expect(links()).toHaveLength(2);
  scope = "two";
  await navigate(user ? "different" : "");
  expect(input().value).toBe("");
  scope = "one";
  await navigate(user);
  expect(input().value).toBe("");
});

it("waits to restore guest search and honors a clear while rechecking the owner", async () => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(error()).mockReturnValueOnce(pending.promise);
  await render("");
  await wait(() => expect(links()).toHaveLength(50));
  await search("Psalm");
  await act(async () => { root.render(null); });
  await render("");
  await wait(() => expect(button("Retry")).toBeTruthy());
  expect(input().value).toBe("");
  await click(button("Retry"));
  await search("waters");
  await click(button("Clear search"));
  pending.resolve(guest("one"));
  await wait(() => expect(links()).toHaveLength(50));
  expect(input().value).toBe("");
});

it("keeps a new row if the replacement read fails, then accepts a server date behind the client", async () => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [] })).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(text()).toContain("No conversations yet"));
  await act(async () => { void list.refetch(); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  await act(async () => {
    list.upsertChat({ id: "0", conversationName: "New Conversation" });
    pending.resolve(Response.json({ chats: [] }));
  });
  await wait(() => expect(list.history.status).toBe("stale"));
  expect(text()).toContain("New Conversation");
  const older = { ...chats[0], modifiedAt: "2001-01-01T00:00:00Z" };
  await act(async () => { list.upsertChat(older); });
  await wait(() => expect(list.chats).toEqual([older]));
});

it("rejects an older rename receipt or undated event after a newer transcript", async () => {
  const rename = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(Response.json({ chats: [chats[0]] })).mockReturnValueOnce(rename.promise).mockResolvedValueOnce(error());
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => { list.renameChat.mutate({ chatId: "0", version: date, conversationName: "Intermediate" }); });
  await wait(() => expect(fetchHistory).toHaveBeenCalledTimes(2));
  const newer = { ...chats[0], modifiedAt: "2026-12-15T00:00:00Z", conversationName: "Newest" };
  await act(async () => {
    list.upsertChat(newer);
    rename.resolve(Response.json({ chat: { ...chats[0], conversationName: "Intermediate", modifiedAt: "2026-12-14T00:00:00Z" } }));
  });
  await wait(() => expect(list.history.status).toBe("stale"));
  expect(list.chats).toEqual([newer]);
  await act(async () => { list.upsertChat({ id: "0", conversationName: "Undated" }); });
  expect(list.chats).toEqual([newer]);
});

it.each([date, "2026-12-15T00:00:00Z"])("keeps a guest rename dated %s over a late transcript while history is unavailable", async modifiedAt => {
  const renamed = { ...chats[0], conversationName: "Confirmed", modifiedAt };
  fetchHistory.mockResolvedValueOnce(guest("one")).mockResolvedValueOnce(Response.json({ chat: renamed })).mockResolvedValueOnce(error());
  await render("");
  await wait(() => expect(links()).toHaveLength(50));
  await act(async () => { await list.renameChat.mutateAsync({ chatId: "0", version: date, conversationName: renamed.conversationName }); });
  await wait(() => expect(button("Retry")).toBeTruthy());
  await render("", { ...chats[0], guestScope: "one" });
  expect(container.querySelector("h1")?.textContent).toBe("Confirmed");
  expect(links()).toHaveLength(0);
  await render("", { ...chats[0], guestScope: "two" });
  expect(container.querySelector("h1")?.textContent).toBe(chats[0].conversationName);
});

it.each(["", "reader"])("never announces a false no-match when the transcript is newer than a delayed list (account %s)", async user => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockReturnValueOnce(pending.promise);
  await render(user, { ...chats[0], conversationName: "Updated", modifiedAt: "2026-12-14T00:00:00Z", guestScope: user ? null : "one" });
  await search("Updated");
  const status = container.querySelector('[role="status"]')!;
  const notices: string[] = [];
  const observer = new MutationObserver(() => notices.push(status.textContent ?? ""));
  observer.observe(status, { childList: true, characterData: true, subtree: true });
  try {
    await act(async () => { pending.resolve(user ? Response.json({ chats }) : guest("one")); });
    await wait(() => expect(links()[0]?.textContent).toBe("Updated"));
    expect(notices).toContain("1 matching title.");
    expect(notices).not.toContain("No titles match your search.");
  } finally {
    observer.disconnect();
  }
});

it("reconciles a delayed list only with a newer transcript from the same guest", async () => {
  const pending = Promise.withResolvers<Response>();
  const transcript = { ...chats[0], conversationName: "Updated", modifiedAt: "2026-12-14T00:00:00Z", guestScope: "one" };
  fetchHistory.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(guest("two"));
  await render("", transcript);
  pending.resolve(guest("one"));
  await wait(() => expect(links()[0]?.textContent).toBe("Updated"));
  await act(async () => { await list.refetch(); });
  await wait(() => expect(reverify).toHaveBeenCalledOnce());
  expect(links()).toHaveLength(0);
  await act(async () => { root.render(null); });
  fetchHistory.mockResolvedValueOnce(guest("two"));
  await render("", { ...chats[0], guestScope: "two" });
  await wait(() => expect(links()[0]?.textContent).toBe(chats[0].conversationName));
});

it.each(["", "reader"])("does not refresh a fresh list on every open (account %s)", async user => {
  fetchHistory.mockResolvedValueOnce(user ? Response.json({ chats }) : guest("one"));
  await render(user);
  await wait(() => expect(links()).toHaveLength(50));
  await click(trigger());
  await click(trigger());
  expect(fetchHistory).toHaveBeenCalledTimes(1);
  expect(links()).toHaveLength(50);
});

it.each(["one", "two"])("carries a new search from a guest transcript during a slow list read only to that guest (next %s)", async scope => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(guest(scope));
  await render("", { ...chats[0], guestScope: "one" });
  await search("Psalm");
  await act(async () => { root.render(null); });
  await render("");
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(input().value).toBe(scope === "one" ? "Psalm" : "");
  expect(links()).toHaveLength(scope === "one" ? 2 : 50);
  pending.resolve(guest("one"));
});

it("keeps search edits made during a returning guest’s session check after an earlier guest change", async () => {
  const pending = Promise.withResolvers<Response>();
  fetchHistory.mockResolvedValueOnce(guest("first")).mockResolvedValueOnce(guest("next")).mockReturnValueOnce(pending.promise);
  await render("");
  await wait(() => expect(list.guestScope).toBe("first"));
  await act(async () => { await client.resetQueries({ queryKey: ["chat-list"] }); });
  await wait(() => expect(list.guestScope).toBe("next"));
  await search("Psalm");
  await act(async () => { void client.resetQueries({ queryKey: ["chat-list"] }); });
  await wait(() => expect(list.history.status).toBe("loading"));
  await search("waters");
  pending.resolve(guest("next"));
  await wait(() => expect(list.history.status).toBe("ready"));
  expect(input().value).toBe("waters");
});

it.each([true, false])("adds only a just-continued chat to a stale list (successful exclusion %s)", async excluded => {
  const saved = { chats: [chats[1]] };
  fetchHistory.mockResolvedValueOnce(Response.json(saved));
  await render();
  await wait(() => expect(links()).toHaveLength(1));
  await act(async () => { root.render(null); });
  recordChatContinuation(client, "0");
  if (excluded) fetchHistory.mockResolvedValueOnce(Response.json(saved));
  fetchHistory.mockResolvedValueOnce(error());
  await render("reader", null);
  if (excluded) {
    await wait(() => expect(list.history.status).toBe("ready"));
    await act(async () => { await list.refetch(); });
  }
  await wait(() => expect(list.history.status).toBe("stale"));
  await render("reader", { ...chats[0], guestScope: null });
  await wait(() => expect(links()).toHaveLength(excluded ? 1 : 2));
  expect(text()).toContain("Showing saved results.");
});

it("moves an active History search and its selection between the drawer and a collapsed desktop column", async () => {
  const media = new EventTarget();
  vi.stubGlobal("matchMedia", () => media);
  async function resize(width: number) {
    vi.stubGlobal("innerWidth", width);
    await act(async () => { media.dispatchEvent(new Event("change")); });
  }
  fetchHistory.mockResolvedValue(Response.json({ chats }));
  await render();
  await wait(() => expect(links()).toHaveLength(50));
  await click(trigger()); // collapse the desktop column
  await resize(360);
  await click(trigger());
  await search("Psalm 23");
  await act(async () => {
    input().focus();
    input().setSelectionRange(2, 6, "backward");
  });
  for (const width of [768, 360]) {
    await resize(width);
    await wait(() => {
      expect(document.activeElement).toBe(input());
      expect(input().value).toBe("Psalm 23");
      expect([input().selectionStart, input().selectionEnd, input().selectionDirection]).toEqual([2, 6, "backward"]);
    });
  }

  await act(async () => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await wait(() => expect(document.activeElement).toBe(trigger()));
  const draft = container.querySelector("textarea")!;
  draft.focus();
  await resize(768);
  await resize(360);
  expect(document.querySelector('[data-sidebar="input"]')).toBeNull();
  expect(document.activeElement).toBe(draft);
});
