// @vitest-environment jsdom
import { act, useEffect, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({
  onChange: null as null | ((value: string) => void),
  params: { chatId: "performance-test" },
  router: { push: vi.fn() },
  search: new URLSearchParams(),
  chats: { chats: [], invalidate: vi.fn(), upsertChat: vi.fn(), removeChat: vi.fn(), renameChat: {}, deleteChat: {} },
  verseMounts: 0,
}));
vi.mock("next/navigation", () => ({ useParams: () => context.params, useRouter: () => context.router, useSearchParams: () => context.search }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/hooks/use-chat-list", () => ({
  useChatDeleted: () => false,
  useChatList: () => context.chats,
  useChatSession: () => ({ suspended: false }),
}));
vi.mock("@/lib/api/contracts/chat", () => ({ getChatResponseSchema: { parse: (v: unknown) => v }, chatStreamEventSchema: { parse: (v: unknown) => v } }));
vi.mock("@/components/chat/chat-shell", () => ({ ChatShell: ({ children, toolbarEnd }: { children: ReactNode; toolbarEnd: ReactNode }) => <><main>{children}</main><header>{toolbarEnd}</header></> }));
vi.mock("@/components/chat/chat-composer", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/chat/chat-composer")>();
  return { ...original, ChatComposer: (props: ComponentProps<typeof original.ChatComposer>) => {
    context.onChange = props.onChange;
    return <original.ChatComposer {...props} />;
  } };
});
vi.mock("@/components/chat/denomination-context-menu", () => ({ DenominationContextMenu: () => null }));
vi.mock("@/components/chat/edit-message-dialog", () => ({ EditMessageDialog: () => null }));
vi.mock("@/components/chat/message-actions", () => ({ MessageActions: () => null }));
vi.mock("react-markdown", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-markdown")>();
  return { ...original, default: vi.fn(original.default) };
});
vi.mock("@/components/BibleVerse", () => ({ BibleVerse: ({ reference }: { reference: string }) => {
  useEffect(() => { context.verseMounts++; }, []);
  return <span>{reference}</span>;
} }));

import ChatPage from "@/app/[chatId]/page";
import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";
import { HeaderConfigProvider } from "@/components/providers/header-config-provider";

function ChatPageWithHeader() {
  return <HeaderConfigProvider><ChatPage /></HeaderConfigProvider>;
}

describe("chat interaction rendering", () => {
  let root: Root;
  let container: HTMLDivElement;
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let activeRequestId: string;
  const messages = Array.from({ length: 10 }, (_, i) => [
    { id: `u${i}`, sender: "user", content: `Question ${i}`, requestId: `r${i}` },
    { id: `a${i}`, sender: "parrot", content: `## Response ${i}\n\n${"Synthetic diagnostic paragraph. ".repeat(40)}`, requestId: `r${i}` },
  ]).flat();
  const transcript = () => ({ chat: { id: context.params.chatId, conversationName: "Test conversation", denomination: "reformed-baptist" }, messages });
  const guestHeaders = { "x-parrot-guest-scope": "guest-one" };
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    HTMLElement.prototype.scrollTo = vi.fn();
    context.verseMounts = 0;
    context.params.chatId = "performance-test";
    stream = undefined;
    fetchMock = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url).endsWith("/messages")) {
        activeRequestId = JSON.parse(String(options?.body)).requestId;
        return new Response(new ReadableStream<Uint8Array>({ start(controller) {
          stream = controller;
          options?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
        } }), { headers: { "Content-Type": "application/x-ndjson" } });
      }
      return Response.json(transcript(), { headers: guestHeaders });
    });
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    context.search.delete("autoSendMessageId");
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([true, false])("labels MCP transcripts and blocks auto-send (origin header supplied: %s)", async hasHeader => {
    context.params.chatId = `mcp1_${"A".repeat(43)}`;
    context.search.set("autoSendMessageId", "u0");
    const saved = transcript();
    fetchMock.mockImplementationOnce(async () => Response.json({
      chat: saved.chat,
      messages: [messages[0]],
    }, { headers: hasHeader ? { "X-Parrot-Chat-Origin": "mcp" } : {} }));
    await act(async () => { root.render(<ChatPageWithHeader />); });
    expect(container.textContent).toContain("Read-only · Started via MCP");
    expect(container.textContent).toContain("Continue this conversation in your connected MCP client.");
    expect(container.querySelector("textarea")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("offers guest owners account options from Share without inspecting or creating a link", async () => {
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const share = container.querySelector<HTMLButtonElement>('header button[aria-label="Share conversation"]');
    expect(share).not.toBeNull();
    await act(async () => { share!.click(); });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("An account is required");
    expect(dialog?.querySelector('a[href="/register"]')?.textContent).toBe("Create an account");
    expect(dialog?.querySelector('a[href="/login"]')?.textContent).toBe("Sign in");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/web/chats/performance-test"]);
  });

  it("does not reparse unchanged messages when typing into a loaded conversation", async () => {
    await act(async () => { root.render(<ChatPageWithHeader />); });
    expect(container.querySelectorAll('[aria-label="Conversation turn"]')).toHaveLength(10);
    vi.mocked(ReactMarkdown).mockClear();
    for (const draft of ["x", "xy", "xyz"]) {
      await act(async () => { context.onChange!(draft); });
      expect(container.querySelector("textarea")?.value).toBe(draft);
      expect(ReactMarkdown).not.toHaveBeenCalled();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("confirms only the eligible reply on screen and carries a pending receipt on the follow-up", async () => {
    const operation = "a".repeat(64);
    fetchMock.mockImplementationOnce(async () => Response.json(transcript(), {
      headers: { ...guestHeaders, "x-parrot-reply-operation": operation, "x-parrot-reply-target": "a0" },
    }));
    let intersect!: (entries: { isIntersecting: boolean }[]) => void;
    const observe = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe = observe;
      disconnect() {}
    });
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      await act(async () => { root.render(<ChatPageWithHeader />); });
      expect(observe).toHaveBeenCalledTimes(1);
      expect(observe.mock.calls[0][0].textContent).toContain("Response 0");
      intersect([{ isIntersecting: true }]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      state.mockReturnValue("visible");
      fetchMock.mockImplementationOnce(() => new Promise(() => {})); // the observation has not reached the server
      document.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
      expect(fetchMock.mock.calls[1][0]).toBe("/api/web/chats/performance-test/reply-visible");
      expect(fetchMock.mock.calls[1][1]?.body).toBe(JSON.stringify({ operation }));
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await act(async () => { context.onChange!("Follow-up"); });
      await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      const sent = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/messages"))!;
      expect(new Headers(sent[1]?.headers).get("x-parrot-visible-operation")).toBe(operation);
    } finally {
      state.mockRestore();
    }
  });

  it("keeps the composer mounted through loading and clears its draft when changing chats", async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const textarea = container.querySelector("textarea")!;
    const status = container.querySelector('[role="status"]');
    expect(textarea.disabled).toBe(true);
    await act(async () => { resolve(Response.json(transcript(), { headers: guestHeaders })); });
    expect(container.querySelector("textarea")).toBe(textarea);
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(textarea.disabled).toBe(false);
    await act(async () => { context.onChange!("Old draft"); });
    context.params = { chatId: "different-chat" };
    await act(async () => { root.render(<ChatPageWithHeader />); });
    expect(container.querySelector("textarea")?.value).toBe("");
  });

  it("submits the draft, updates only streaming Markdown, and retains stop recovery", async () => {
    await act(async () => { root.render(<ChatPageWithHeader />); });
    await act(async () => { context.onChange!("  New question  "); });
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const sent = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/messages"))!;
    expect(JSON.parse(String(sent[1]?.body)).message).toBe("New question");
    expect(container.querySelector("textarea")?.value).toBe("");
    expect(container.querySelector("textarea")?.disabled).toBe(true);
    const status = container.querySelector('[role="status"]');
    for (const content of ["Checking sources.", "Comparing a longer description of the sources."]) {
      vi.mocked(ReactMarkdown).mockClear();
      await act(async () => {
        stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "progress", title: "Working", content }) + "\n"));
      });
      expect(container.querySelector('[role="status"]')).toBe(status);
      expect(status?.textContent).toContain(content);
      expect(ReactMarkdown).not.toHaveBeenCalled();
    }
    for (const content of ["New answer", " continues"]) {
      vi.mocked(ReactMarkdown).mockClear();
      await act(async () => {
        stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "parrot", requestId: activeRequestId, content }) + "\n"));
      });
      expect(ReactMarkdown).toHaveBeenCalledTimes(1);
    }
    expect(container.textContent).toContain("New answer continues");
    const stop = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Stop")!;
    await act(async () => { stop.click(); });
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/stop"))).toBe(true);
    expect(container.querySelector("textarea")?.disabled).toBe(false);
  });

  it("preserves Bible verse components as more answer text arrives", async () => {
    await act(async () => { root.render(<MarkdownWithBibleVerses content="Read John 3:16." />); });
    expect(context.verseMounts).toBe(1);
    await act(async () => { root.render(<MarkdownWithBibleVerses content="Read John 3:16. More explanation." />); });
    expect(context.verseMounts).toBe(1);
    expect(container.textContent).toContain("More explanation.");
  });
});
