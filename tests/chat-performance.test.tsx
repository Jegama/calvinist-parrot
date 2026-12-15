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

  it("previews rendered openings without moving the transcript, then focuses the requested Parrot message", async () => {
    const openings = [
      "## **Let us** [read](https://example.invalid)\n\nthis Psalm together.",
      "Let us read this Psalm again.",
      "*Grace* alone.",
    ];
    fetchMock.mockImplementationOnce(async () => Response.json({
      ...transcript(), messages: openings.map((content, index) => ({
        id: "stable:" + index, sender: "parrot", content,
      })),
    }, { headers: guestHeaders }));
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const transcriptNode = container.querySelector<HTMLElement>('[aria-label="Conversation messages"]')!;
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="Parrot responses"] button'));
    expect(buttons.map(button => button.textContent)).toEqual([
      "Response 1 · Let us read this Psalm…",
      "Response 2 · Let us read this Psalm…",
      "Response 3 · Grace alone.",
    ]);
    expect(buttons.map(button => button.tabIndex)).toEqual([-1, -1, 0]);
    transcriptNode.scrollTop = 350;
    await act(async () => buttons[2].focus());
    for (const [key, index] of [["Home", 0], ["ArrowDown", 1], ["End", 2], ["ArrowUp", 1]] as const) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(buttons[index]);
      expect(buttons.filter(button => button.tabIndex === 0)).toEqual([buttons[index]]);
      expect(transcriptNode.scrollTop).toBe(350);
    }
    await act(async () => buttons[1].click());
    expect(document.activeElement?.id).toBe("response-stable:1");
    expect(transcriptNode.scrollTop).not.toBe(350);
  });

  it("returns from the response list without jumping unless a row is chosen", async () => {
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const transcriptNode = container.querySelector<HTMLElement>('[aria-label="Conversation messages"]')!;
    transcriptNode.scrollTop = 350;
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Jump to response"]')!;
    await act(async () => { trigger.focus(); trigger.click(); });
    expect(document.querySelectorAll('[role="dialog"] button[aria-current]')).toHaveLength(1);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(transcriptNode.scrollTop).toBe(350);
    await act(async () => trigger.click());
    const row = document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
    expect(row.textContent).toContain("Response 1 ·");
    await act(async () => row.click());
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("response-a0"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("skips to the editor, returns to a reflowed turn and resumes following only on Jump to latest", async () => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const reader = container.querySelector<HTMLElement>('[aria-label="Conversation messages"]')!;
    const editor = container.querySelector("textarea")!;
    const action = (name: string) => [...container.querySelectorAll("button")].find(button => button.textContent === name)!;
    let width = 360;
    let turnHeight = 800;
    Object.defineProperties(reader, {
      clientWidth: { get: () => width }, clientHeight: { value: 400 },
      scrollHeight: { get: () => 10 * turnHeight },
    });
    for (const [index, article] of Array.from(reader.querySelectorAll("article")).entries()) {
      article.getBoundingClientRect = () => new DOMRect(0, index * turnHeight - reader.scrollTop, width, turnHeight);
    }
    const scroll = (top: number) => act(async () => {
      reader.scrollTop = top;
      reader.dispatchEvent(new Event("scroll"));
    });
    await act(async () => resize());
    await scroll(5 * turnHeight + 87);
    expect(container.querySelector('[aria-label="Parrot responses"] [aria-current]')?.textContent).toContain("Response 6 ·");
    const skip = action("Jump to reply");
    await act(async () => { skip.focus(); skip.click(); });
    expect(document.activeElement).toBe(editor);
    await act(async () => { context.onChange!("Keep my draft"); });
    editor.setSelectionRange(4, 7);
    width = 768;
    turnHeight = 380;
    // Some browsers clamp to the new bottom before delivering ResizeObserver.
    await scroll(reader.scrollHeight - reader.clientHeight);
    await act(async () => resize());
    expect(reader.scrollTop).toBe(5 * turnHeight + 87);
    expect(document.activeElement).toBe(editor);
    expect([editor.value, editor.selectionStart, editor.selectionEnd]).toEqual(["Keep my draft", 4, 7]);
    await scroll(120);
    await act(async () => action("Back to reading").click());
    expect(reader.scrollTop).toBe(5 * turnHeight + 87);
    expect(document.activeElement).toBe(skip);
    await scroll(reader.scrollTop);
    await act(async () => skip.click());
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const append = () => act(async () => {
      stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "parrot", requestId: activeRequestId, content: "Another line." }) + "\n"));
    });
    await append();
    expect(reader.scrollTop).toBe(5 * turnHeight + 87);
    await act(async () => action("Back to reading").click());
    expect(document.activeElement).toBe(reader);
    await act(async () => action("Jump to latest").click());
    expect(reader.scrollTop).toBe(reader.scrollHeight);
    turnHeight += 15;
    await append();
    expect(reader.scrollTop).toBe(reader.scrollHeight);
    expect(action("Jump to latest")).toBeUndefined();
  });

  it("keeps the same character in view when a streaming paragraph grows before a resize", async () => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    await act(async () => { root.render(<ChatPageWithHeader />); });
    await act(async () => { context.onChange!("Tell me a story"); });
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const append = (content: string) => act(async () => {
      stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "parrot", requestId: activeRequestId, content }) + "\n"));
    });
    await append("A paragraph with many lines. ".repeat(100));
    const reader = container.querySelector<HTMLElement>('[aria-label="Conversation messages"]')!;
    const paragraph = reader.querySelector("article:last-child h2[data-response-id] + div p")!.firstChild!;
    let columns = 20;
    Object.defineProperties(reader, {
      clientWidth: { get: () => columns * 10 }, clientHeight: { value: 400 },
      scrollHeight: { value: 5000 },
    });
    // Model a 20px line of fixed-width text. Appending to a text node resets live ranges.
    const createRange = document.createRange.bind(document);
    const ranges = vi.spyOn(document, "createRange").mockImplementation(() => {
      const range = createRange();
      const rect = () => {
        if (range.startContainer !== paragraph) return new DOMRect(0, -100, 100, 20);
        const row = Math.floor(range.startOffset / columns);
        const rows = Math.ceil(range.endOffset / columns) - row;
        return new DOMRect(0, row * 20 - reader.scrollTop, 200, rows * 20);
      };
      range.getBoundingClientRect = rect;
      range.getClientRects = () => [rect()] as unknown as DOMRectList;
      return range;
    });
    try {
      await act(async () => resize());
      await act(async () => {
        reader.scrollTop = 1000;
        reader.dispatchEvent(new Event("scroll"));
      });
      await append("More lines.");
      expect(reader.scrollTop).toBe(1000);
      columns = 40;
      await act(async () => resize());
      expect(reader.scrollTop).toBe(500);
      columns = 20;
      await act(async () => resize());
      expect(reader.scrollTop).toBe(1000);
    } finally {
      ranges.mockRestore();
    }
  });

  it("keeps a live response current and completes a list jump as its saved ID arrives", async () => {
    await act(async () => { root.render(<ChatPageWithHeader />); });
    await act(async () => { context.onChange!("Tell me a story"); });
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const content = "A story about a garden.";
    await act(async () => {
      stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "parrot", requestId: activeRequestId, content }) + "\n"));
    });
    const reader = container.querySelector<HTMLElement>('[aria-label="Conversation messages"]')!;
    const current = () => container.querySelector('[aria-label="Parrot responses"] [aria-current]');
    Object.defineProperty(reader, "scrollHeight", { value: 3000 });
    await act(async () => {
      reader.scrollTop = 2100;
      reader.dispatchEvent(new Event("scroll"));
    });
    expect(current()?.textContent).toContain("Response 11 ·");
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Jump to response"]')!;
    await act(async () => trigger.click());
    const row = document.querySelector<HTMLButtonElement>('[role="dialog"] [aria-current]')!;
    fetchMock.mockImplementationOnce(async () => Response.json({
      ...transcript(),
      messages: [...messages,
        { id: "saved-question", sender: "user", content: "Tell me a story", requestId: activeRequestId },
        { id: "saved-answer", sender: "parrot", content, requestId: activeRequestId },
      ],
    }, { headers: guestHeaders }));
    await act(async () => {
      row.click();
      stream!.enqueue(new TextEncoder().encode('{"type":"done"}\n'));
      stream!.close();
    });
    expect(current()?.textContent).toContain("Response 11 ·");
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("response-saved-answer"));
  });

  it("closes the list when its only streamed response fails and keeps it closed on retry", async () => {
    const question = () => Response.json({ ...transcript(), messages: [messages[0]] }, { headers: guestHeaders });
    fetchMock.mockResolvedValueOnce(question());
    await act(async () => { root.render(<ChatPageWithHeader />); });
    const retry = async () => {
      const button = [...container.querySelectorAll("button")].find(node => node.textContent === "Retry reply")!;
      await act(async () => button.click());
      await act(async () => {
        stream!.enqueue(new TextEncoder().encode(JSON.stringify({ type: "parrot", requestId: activeRequestId, content: "A beginning" }) + "\n"));
      });
    };
    await retry();
    const trigger = () => container.querySelector<HTMLButtonElement>('[aria-label="Jump to response"]');
    await act(async () => trigger()!.click());
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(question());
    await act(async () => stream!.close());
    expect(trigger()).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Conversation messages"));
    await retry();
    expect(trigger()).toBeTruthy();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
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
