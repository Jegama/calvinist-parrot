// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalResponses } from "@/tests/fixtures/journal-responses";
import { accountDraftScope } from "@/lib/question-draft";
import JournalPage from "./page";

const session = { user: { $id: "reader", registration: "2027-01-02T14:00:00Z" }, draftGeneration: null, refresh: async () => true };
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => session }));
const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => viewport.mobile }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
});

afterEach(() => {
  viewport.mobile = false;
  vi.useRealTimers();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Personal Journal draft recovery", () => {
  const text = " A fictional journal entry.\n".repeat(60);
  const editor = () => document.querySelector("textarea")!;
  const waitForRefresh = (reads: number) => vi.waitFor(
    () => expect(scopes).toHaveLength(reads + (detail ? 2 : 1)), { interval: 10 },
  );
  const click = (label: string, { expectRefresh = true } = {}) => act(async () => {
    const button = Array.from(document.querySelectorAll("button")).find(b =>
      b.textContent?.trim() === label && !b.closest('[aria-hidden="true"]')
    );
    expect(button, label).toBeDefined();
    const requests = submit.mock.calls.length;
    const reads = scopes.length;
    button!.click();
    if (label === "Save Entry" || label === "Retry reflection") {
      // WebCrypto computes the account precondition asynchronously.
      await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(requests + 1), { interval: 10 });
      if (expectRefresh) await waitForRefresh(reads);
    }
  });
  const write = (value = text) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(), value);
    editor().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const escape = () => act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  const stream = (...events: object[]) => new Response(events.map(event => JSON.stringify(event)).join("\n"));
  const pending = {
    id: "confirmed", entryDate: "2026-12-14", entryText: text, tags: [], generationStatus: "pending",
  };
  const progress = "Your entry was saved. Your reflection is still in progress.";
  const poll = () => act(async () => {
    const reads = scopes.length;
    await vi.advanceTimersByTimeAsync(3000);
    await waitForRefresh(reads);
  });

  let root: Root;
  let client: QueryClient;
  let container: HTMLDivElement;
  let saved: object[];
  let detail: object | undefined;
  let offline: boolean;
  let scopes: (string | null)[];
  const submit = vi.fn<typeof fetch>();
  const visit = () => act(async () => {
    root.render(<QueryClientProvider client={client}><JournalPage /></QueryClientProvider>);
  });

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    saved = [];
    detail = undefined;
    offline = false;
    scopes = [];
    const entries = { entries: [], page: 1, totalPages: 0, total: 0 };
    client.setQueryData(["journal", "entries", "reader", 1, "", []], entries);
    client.setQueryData(["household", "status", "reader"], { hasHousehold: false });
    client.setQueryData(["journal", "focus", "reader"], { entriesAnalyzed: 0 });
    submit.mockReset();
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) => {
      options?.signal?.throwIfAborted();
      if (url.startsWith("/api/journal/focus?")) {
        return Promise.resolve(Response.json({ entriesAnalyzed: saved.length, recurringThemes: [], periodDays: 30 }));
      }
      if (!options?.method && url.startsWith("/api/journal/entries")) {
        scopes.push(new Headers(options?.headers).get("x-parrot-draft-scope"));
      }
      if (url.startsWith("/api/journal/entries?")) {
        if (offline) return Promise.reject(new Error("Offline"));
        return Promise.resolve(Response.json({ ...entries, entries: saved, total: saved.length }));
      }
      if (url === "/api/journal/entries/confirmed" && detail) {
        if (detail instanceof Promise || detail instanceof Response) return Promise.resolve(detail);
        return Promise.resolve(Response.json(detail));
      }
      return submit(url, options);
    });
    await visit();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });

  it("shows the private audience and word limits before typing and leaves invalid entries editable", async () => {
    await click("Write Today's Entry");
    const dialog = document.querySelector('[role="dialog"]')!;
    const save = Array.from(dialog.querySelectorAll("button")).find(node => node.textContent?.trim() === "Save Entry")!;
    expect(dialog.textContent).toContain("15–2,000 words");
    expect(dialog.textContent).toContain("Your journal entry stays private.");
    for (const [count, message] of [[13, "Add 2 more words"], [14, "Add 1 more word"], [15, ""],
      [2002, "Remove 2 words"], [2001, "Remove 1 word"], [2000, ""]] as const) {
      const words = "  two-words!\n\t".repeat(count);
      await write(words);
      expect(save.disabled).toBe(!!message);
      expect(editor().disabled).toBe(false);
      expect(editor().value).toBe(words);
      if (message) expect(dialog.textContent).toContain(message);
      else expect(dialog.textContent).not.toMatch(/Add \d+ more words?|Remove \d+ words?/);
    }
    expect(submit).not.toHaveBeenCalled();
  });

  it("permits native scrolling on open and reveals a hidden editor or focused discard after resize", async () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    const observers = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly resize: () => void) {}
      observe(element: Element) { observers.set(element, this.resize); }
      disconnect() {
        for (const [element, resize] of observers) if (resize === this.resize) observers.delete(element);
      }
    });
    await click("Write Today's Entry");
    expect(focus).toHaveBeenCalledWith();
    await write("A short draft.");
    const field = editor();
    const panel = field.parentElement!;
    const discard = panel.querySelector("button")!;
    field.scrollIntoView = vi.fn();
    discard.scrollIntoView = vi.fn();
    expect(document.activeElement).toBe(field);
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 90, 320, 220));
    const editorBounds = vi.spyOn(field, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 110, 280, 300));
    observers.get(panel)!();
    expect(field.scrollIntoView).not.toHaveBeenCalled();
    expect(discard.scrollIntoView).not.toHaveBeenCalled();
    editorBounds.mockReturnValue(new DOMRect(0, 340, 280, 300));
    observers.get(panel)!();
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(document.activeElement).toBe(field);
    discard.focus();
    observers.get(panel)!();
    expect(discard.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    expect(document.activeElement).toBe(discard);
    expect(field.value).toBe("A short draft.");
    await escape();
    expect(observers.has(panel)).toBe(false);
  });

  it("keeps the exact long entry after Escape and a remount until deliberate discard", async () => {
    await click("Start Your First Entry");
    await write();
    expect(text.length).toBe(1680);
    await escape();
    expect(editor()).toBeNull();
    expect(container.textContent).toContain("Resume your journal entry?");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Resume draft"));
    await act(async () => root.render(null));
    await visit();
    await click("Resume draft");
    expect(editor().value).toBe(text);
    expect(document.activeElement).toBe(editor());
    expect(document.body.textContent).toContain("Draft saved on this device");
    await click("Discard draft");
    await click("Keep editing");
    expect(editor().value).toBe(text);
    await click("Discard draft");
    await click("Discard draft");
    await click("Write Today's Entry");
    expect(editor().value).toBe("");
    expect(submit).not.toHaveBeenCalled();
  });

  it("makes local cleanup available inside the mobile details dialog immediately after saving", async () => {
    viewport.mobile = true;
    await visit();
    await click("Write Today's Entry");
    await write();
    const blocked = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "removeItem").mockImplementation(() => {
      throw new Error("Removal blocked");
    });
    const complete = { ...pending, generationStatus: "complete" };
    saved = [complete];
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: complete, replayed: true }));
    await click("Save Entry");
    const detail = document.querySelector('[role="dialog"]')!;
    expect(detail.textContent).toContain("Retry removal");
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    blocked.mockRestore();
    await click("Retry removal");
    expect(detail.textContent).not.toContain("Retry removal");
    expect(window.sessionStorage.length).toBe(0);
    expect(submit).toHaveBeenCalledOnce();
  });

  it("retains the draft until a receipt and retries only the saved entry’s reflection", async () => {
    await click("Write Today's Entry");
    await write();
    submit.mockRejectedValueOnce(new TypeError("Offline"));
    await click("Save Entry", { expectRefresh: false });
    expect(editor().value).toBe(text);
    const body = JSON.parse(String(submit.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ draftId: expect.any(String), entryText: text });
    submit.mockResolvedValueOnce(stream(
      { type: "entry_created", entry: { id: body.draftId, entryText: text, entryDate: "2026-12-14", tags: [] } },
      { type: "error", message: "Provider unavailable" },
    ));
    await click("Save Entry");
    expect(JSON.parse(String(submit.mock.calls[1][1]?.body))).toEqual(body);
    expect(editor()).toBeNull();
    expect(container.textContent).toContain("Your entry was saved. We couldn’t finish the reflection.");
    submit.mockResolvedValueOnce(stream({ type: "error", message: "Provider unavailable" }));
    await click("Retry reflection");
    expect(submit.mock.calls.map(([url]) => url)).toEqual([
      "/api/journal/entries", "/api/journal/entries", `/api/journal/entries/${body.draftId}/reprocess`,
    ]);
    await click("Write Today's Entry");
    expect(editor().value).toBe("");
  });

  it("warns on Escape when storage is full and keeps the editor usable", async () => {
    vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem")
      .mockImplementation(() => { throw new Error("quota"); });
    await click("Write Today's Entry");
    await write();
    expect(document.body.textContent).toContain("We couldn’t save this draft. Keep this page open.");
    await escape();
    await click("Keep editing");
    expect(editor().disabled).toBe(false);
    expect(editor().value).toBe(text);
    await escape();
    await click("Discard draft");
    expect(editor()).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(["disconnect", "retry conflict"])("shows the persisted reflection after a %s", async scenario => {
    await click("Write Today's Entry");
    await write();
    const entry = { id: "confirmed", entryDate: "2026-12-14", entryText: text, tags: [] };
    const completed = {
      ...entry, generationStatus: "complete",
      aiOutput: { call1: { ...journalResponses.title, title: "Confirmed reflection" }, call2: null },
    };
    const disconnected = scenario === "disconnect";
    saved = disconnected ? [completed] : [{ ...entry, generationStatus: "failed" }];
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry }));
    await click("Save Entry");
    if (!disconnected) {
      saved = [];
      detail = completed;
      submit.mockResolvedValueOnce(Response.json({ error: "Already complete" }, { status: 409 }));
      await click("Retry reflection");
    }
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain("We couldn’t finish the reflection");
    expect(container.textContent).toContain("Confirmed reflection");
    expect(submit.mock.calls.filter(([url]) => url === "/api/journal/entries")).toHaveLength(1);
  });

  it("combines saved partial guidance with the newer overview after a disconnect", async () => {
    await click("Write Today's Entry");
    await write();
    const entry = { id: "confirmed", entryDate: "2026-12-14", entryText: text, tags: [] };
    const overview = { ...journalResponses.title, title: "Most recent overview" };
    saved = [{
      ...entry, generationStatus: "partial",
      aiOutput: { call1: { ...journalResponses.title, ...journalResponses.scripture, scripture: [], safetyFlags: ["URGENT_MEDICAL_EMERGENCY"] }, call2: null },
    }];
    submit.mockResolvedValueOnce(stream(
      { type: "entry_created", entry },
      { type: "call1a_complete", call1a: overview },
      { type: "call1b_complete", call1b: journalResponses.heartReflection },
    ));
    await click("Save Entry");
    expect(container.textContent).toContain("Possible medical emergency noted");
    expect(container.textContent).toContain(overview.title);
    expect(container.textContent).toContain(journalResponses.scripture.practicalNextSteps[0]);
    expect(container.textContent).toContain(journalResponses.heartReflection.heartReflection[0]);
    expect(container.textContent).toContain("Retry reflection");
  });

  it("checks a replayed pending entry outside the list until it completes", async () => {
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: pending, replayed: true }));
    await click("Save Entry");
    expect(container.textContent).toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");
    expect(editor()).toBeNull();
    detail = {
      ...pending, generationStatus: "complete",
      aiOutput: { call1: { ...journalResponses.title, title: "Finished after replay" }, call2: null },
    };
    await poll();
    expect(container.textContent).toContain("Finished after replay");
    // Initial list, poll list, then the detail hidden by the filter.
    const scope = await accountDraftScope("reader");
    expect(scopes).toEqual([scope, scope, scope]);
    expect(container.textContent).not.toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("preserves newer streamed sections through a pending refresh and a partial result", async () => {
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    saved = [pending];
    const title = "Overview before interruption";
    submit.mockResolvedValueOnce(stream(
      { type: "entry_created", entry: pending },
      { type: "call1a_complete", call1a: { ...journalResponses.title, title } },
    ));
    await click("Save Entry");
    expect(container.textContent).toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    saved = [{
      ...pending, generationStatus: "partial",
      aiOutput: { call1: { ...journalResponses.title, ...journalResponses.scripture, scripture: [] }, call2: null },
    }];
    await poll();
    expect(container.textContent).toContain(title);
    expect(container.textContent).toContain(journalResponses.scripture.practicalNextSteps[0]);
    expect(container.textContent).toContain("Retry reflection");
    expect(container.textContent).not.toContain(progress);
  });

  it("waits after a busy retry and only offers retry again after a confirmed failure", async () => {
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const failed = { ...pending, generationStatus: "failed" };
    saved = [failed];
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: failed, replayed: true }));
    await click("Save Entry");
    saved = [];
    submit.mockResolvedValueOnce(Response.json({
      error: "Reflection already in progress.", generationStatus: "pending",
    }, { status: 409 }));
    await click("Retry reflection");
    expect(container.textContent).toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");
    detail = failed;
    await poll();
    expect(container.textContent).toContain("Retry reflection");
    expect(container.textContent).not.toContain(progress);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it.each(["complete", "pending"])("keeps a %s retry in the matching account’s cache when the list refresh fails", async generationStatus => {
    const partial = { ...pending, generationStatus: "partial" };
    const sibling = { ...partial, id: "sibling", entryText: "Another entry" };
    const key = ["journal", "entries", "reader", 1, "", []];
    const other = ["journal", "entries", "other", 1, "", []];
    client.setQueryData(other, { entries: [partial] });
    await click("Write Today's Entry");
    await write();
    saved = [partial, sibling];
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: partial, replayed: true }));
    await click("Save Entry");
    offline = true;
    const done = { type: "done", call1: journalResponses.title, call2: null };
    submit.mockResolvedValueOnce(generationStatus === "complete"
      ? stream(done)
      : Response.json({ generationStatus, error: "Reflection already in progress." }, { status: 409 }));
    await click("Retry reflection");
    expect(client.getQueryData(key)).toMatchObject({ entries: [{ ...partial, generationStatus }, sibling] });
    expect(client.getQueryData(other)).toEqual({ entries: [partial] });
    expect(container.textContent).not.toContain("Retry reflection");
  });

  it.each(["save", "replay", "retry", "already complete", "readback"])("keeps a confirmed reflection across cached lists and navigation (%s)", async scenario => {
    const key = ["journal", "entries", "reader", 1, "", []];
    const filtered = ["journal", "entries", "reader", 1, "other", []];
    const partial = { ...pending, generationStatus: "partial" };
    const complete = {
      ...pending, generationStatus: "complete",
      aiOutput: { call1: { ...journalResponses.title, title: "Confirmed once" }, call2: null },
    };
    const done = { type: "done", ...complete.aiOutput };
    const replay = { type: "entry_created", entry: complete, replayed: true };
    const receipt = { type: "entry_created", entry: pending };
    const disconnectAfter = (...events: object[]) => new Response(new ReadableStream({
      pull(controller) {
        const event = events.shift();
        if (event) controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
        else controller.error(new Error("Connection dropped after the last line"));
      },
    }, { highWaterMark: 0 }));

    client.setQueryData(filtered, { entries: [partial] });
    await click("Write Today's Entry");
    await write();
    saved = [partial];
    if (scenario === "retry" || scenario === "already complete") {
      submit.mockResolvedValueOnce(stream({ ...receipt, replayed: true, entry: partial }));
      await click("Save Entry");
      offline = true;
      submit.mockResolvedValueOnce(scenario === "retry"
        ? disconnectAfter(done)
        : Response.json({ generationStatus: "complete", entry: complete }, { status: 409 }));
      await click("Retry reflection");
    } else {
      if (scenario === "readback") saved = [complete];
      submit.mockResolvedValueOnce(scenario === "save" ? disconnectAfter(receipt, done)
        : scenario === "replay" ? disconnectAfter(replay) : stream(receipt));
      await click("Save Entry");
    }
    expect(container.textContent).toContain("Confirmed once");
    expect(container.textContent).not.toContain("We couldn’t check");
    expect(container.textContent).not.toContain("Retry");
    expect(client.getQueryData(key)).toMatchObject({ entries: [complete] });
    expect(client.getQueryData(filtered)).toMatchObject({ entries: [complete] });
    await act(async () => root.render(null));
    await visit();
    expect(container.textContent).not.toContain("Retry");
  });

  it("cancels a departed filter so its late partial response cannot revive Retry", async () => {
    const partial = { ...pending, generationStatus: "partial" };
    saved = [partial];
    await click("Write Today's Entry");
    await write();
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: partial, replayed: true }));
    await click("Save Entry");

    const transport = fetch;
    const delayed = Promise.withResolvers<Response>();
    let first: AbortSignal | null | undefined;
    let requests = 0;
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) => {
      if (url.includes("search=fictional") && ++requests === 1) {
        first = options?.signal;
        return delayed.promise;
      }
      return transport(url, options);
    });
    await search("fictional");
    await vi.waitFor(() => expect(requests).toBe(1));
    await search("");
    const complete = { ...pending, generationStatus: "complete", aiOutput: { call1: journalResponses.title, call2: null } };
    saved = [complete];
    submit.mockResolvedValueOnce(Response.json({ generationStatus: "complete", entry: complete }, { status: 409 }));
    await click("Retry reflection");
    await act(async () => delayed.resolve(Response.json({ entries: [partial] })));
    expect(first?.aborted).toBe(true);
    await search("fictional");
    await act(async () => {
      await vi.waitFor(() => expect(requests).toBe(2));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(client.getQueryData(["journal", "entries", "reader", 1, "fictional", []])).toMatchObject({ entries: [complete] });
    expect(container.textContent).not.toContain("Retry");
  });

  it.each(["save", "retry"])("keeps progress and reflection updates off a different completed entry during %s", async scenario => {
    const selected = {
      ...pending, id: "second", entryText: "The other entry", generationStatus: "complete",
      aiOutput: {
        call1: { ...journalResponses.title, title: "The selected reflection" },
        call2: {
          ...journalResponses.suggestedPrayerRequests,
          suggestedPrayerRequests: [{ title: "The selected prayer", notes: "Remember this.", linkedScripture: null }],
        },
      },
    };
    const failed = { ...pending, generationStatus: "failed" };
    saved = scenario === "save" ? [selected] : [selected, failed];
    await act(async () => {
      client.setQueryData(["journal", "entries", "reader", 1, "", []], { entries: saved });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: object) => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    await click("Write Today's Entry");
    await write();
    if (scenario === "retry") {
      submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: failed, replayed: true }));
      await click("Save Entry");
    }
    submit.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { controller = c; } })));
    await click(scenario === "save" ? "Save Entry" : "Retry reflection", { expectRefresh: false });
    if (scenario === "save") await act(async () => send({ type: "entry_created", entry: pending }));
    await open(0);
    expect(container.textContent).toContain("The selected prayer");
    const overview = { ...journalResponses.title, title: "Different reflection" };
    await act(async () => {
      send({ type: "progress", message: "Different progress" });
      send({ type: "call1a_complete", call1a: overview });
      send({ type: "call1b_complete", call1b: journalResponses.heartReflection });
      send({ type: "call1c_complete", call1c: { ...journalResponses.scripture, scripture: [] } });
      send({ type: "call2_complete", call2: { ...journalResponses.suggestedPrayerRequests, suggestedPrayerRequests: [] } });
    });
    expect(container.textContent).not.toContain("Different progress");
    expect(container.textContent).not.toContain(overview.title);
    expect(container.textContent).not.toContain(journalResponses.heartReflection.heartReflection[0]);
    expect(container.textContent).not.toContain(journalResponses.scripture.practicalNextSteps[0]);
    expect(container.textContent).toContain("The selected prayer");
    const reads = scopes.length;
    await act(async () => {
      send({ type: "done", call1: overview, call2: null });
      controller.close();
      await waitForRefresh(reads);
    });
    expect(container.textContent).toContain(selected.entryText);
    expect(container.textContent).toContain("The selected prayer");
  });

  it.each([true, false])("refreshes a pending entry after reload (opened %s)", async opened => {
    await act(async () => root.render(null));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    client.setQueryData(["journal", "entries", "reader", 1, "", []], { entries: [pending], page: 1, totalPages: 1, total: 1 });
    await visit();
    expect(container.textContent).toContain("Reflection in progress");
    expect(container.textContent).not.toContain("Retry");
    if (opened) {
      await open(0);
      expect(container.textContent).toContain(progress);
    }
    saved = [{ ...pending, generationStatus: "failed" }];
    await poll();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain(opened ? "Retry reflection" : "Retry");
    expect(container.textContent).not.toContain("Reflection in progress");
    expect(submit).not.toHaveBeenCalled();
  });

  it("does not report a stale pending status or offer retry while the check is offline", async () => {
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: pending, replayed: true }));
    await click("Save Entry");
    detail = new Response(null, { status: 503 });
    await poll();
    expect(container.textContent).toContain("We couldn’t check the reflection yet");
    expect(container.textContent).not.toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");
    detail = { ...pending, generationStatus: "partial" };
    await poll();
    expect(container.textContent).toContain("Retry reflection");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("ignores a late detail check after selecting another entry", async () => {
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const other = { ...pending, id: "other", entryText: "The selected entry", generationStatus: "complete" };
    saved = [other];
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: pending, replayed: true }));
    await click("Save Entry");
    const held = Promise.withResolvers<Response>();
    detail = held.promise;
    await poll();
    await open(0);
    await act(async () => held.resolve(Response.json({ ...pending, generationStatus: "failed" })));
    expect(container.textContent).not.toContain(text);
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain(progress);
  });

  const failedEntry = (id: string) => ({ ...pending, id, entryText: `Entry about ${id}`, generationStatus: "failed" });
  function reflection(title: string) {
    return {
      call1: { ...journalResponses.title, title },
      call2: {
        ...journalResponses.suggestedPrayerRequests,
        suggestedPrayerRequests: [{ title: `Pray for ${title}`, notes: `Remember ${title}.`, linkedScripture: null }],
      },
    };
  }
  const seed = async (...entries: object[]) => act(async () => {
    saved = entries;
    client.setQueryData(["journal", "entries", "reader", 1, "", []], { entries, total: entries.length });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  function startStream(confirmed?: Promise<void>) {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream({ start(c) { controller = c; } }));
    submit.mockImplementationOnce(async () => {
      await confirmed;
      return response;
    });
    return {
      send: (event: object) => act(async () => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"))),
      end: () => act(async () => controller.close()),
    };
  }
  const titles = () => container.querySelectorAll<HTMLButtonElement>("h3 button");
  const open = (index: number) => act(async () => titles()[index].click());
  const search = (value: string) => act(async () => {
    const input = container.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  function displayPilot() {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2027-01-03T14:00:00Z"));
    const observe = vi.fn();
    let intersect!: (entries: { isIntersecting: boolean; intersectionRatio: number }[]) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe = observe;
      disconnect() {}
    });
    const transport = fetch;
    const display = vi.fn<(url: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", (url: string, options: RequestInit) =>
      url.endsWith("/display") ? display(url, options) : transport(url, options));
    return { observe, display, show: (ratio = 1) => intersect([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]) };
  }

  it("renders the complete reflection automatically and only reports it once in the viewport", async () => {
    const { observe, display, show } = displayPilot();
    await click("Write Today's Entry");
    await write();
    const attempt = startStream();
    await click("Save Entry", { expectRefresh: false });
    await attempt.send({ type: "entry_created", entry: pending });
    const aiOutput = reflection("Friend");
    await attempt.send({ type: "call1a_complete", call1a: aiOutput.call1 });
    expect(observe).not.toHaveBeenCalled();
    await attempt.send({ type: "done", ...aiOutput });
    expect(observe.mock.calls[0][0].textContent).toContain(aiOutput.call1.situationSummary);
    show(0);
    expect(display).not.toHaveBeenCalled();
    show();
    show();
    expect(display).toHaveBeenCalledExactlyOnceWith("/api/journal/entries/confirmed/display", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visit: "original" }), keepalive: true,
    });
    await attempt.end();
  });

  it.each(["save", "generation"])("shows the finished reflection on return after backgrounding during %s", async stage => {
    const { observe, display, show } = displayPilot();
    const hidden = vi.spyOn(document, "hidden", "get");
    const state = vi.spyOn(document, "visibilityState", "get");
    const background = (away: boolean) => act(async () => {
      hidden.mockReturnValue(away);
      state.mockReturnValue(away ? "hidden" : "visible");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await click("Write Today's Entry");
    await write();
    const attempt = startStream();
    await click("Save Entry", { expectRefresh: false });
    if (stage === "save") await background(true);
    await attempt.send({ type: "entry_created", entry: pending });
    if (stage === "generation") await background(true);
    await attempt.send({ type: "done", ...reflection("Friend") });
    expect(observe).not.toHaveBeenCalled();
    await background(false);
    expect(container.textContent).toContain("Pray for Friend");
    show();
    expect(display.mock.calls[0][1].body).toBe(JSON.stringify({ visit: "return" }));
    await attempt.end();
  });

  it.each(["original", "return"])("preserves the %s visit when a failed reflection is retried", async visit => {
    const { display, show } = displayPilot();
    await seed();
    await click("Write Today's Entry");
    await write();
    saved = [failedEntry(pending.id)];
    submit.mockResolvedValueOnce(stream(
      { type: "entry_created", entry: pending }, { type: "error", message: "Try again" },
    ));
    await click("Save Entry");
    if (visit === "return") {
      await click("Close entry");
      await open(0);
    }
    submit.mockResolvedValueOnce(stream({ type: "done", ...reflection("Friend") }));
    await click("Retry reflection");
    show();
    expect(display.mock.calls[0][1].body).toBe(JSON.stringify({ visit }));
  });

  it("ignores delayed display callbacks behind a dialog or after collection ends", async () => {
    const { observe, display, show } = displayPilot();
    await seed({ ...pending, generationStatus: "complete", aiOutput: reflection("Friend") });
    await open(0);
    await click("Delete Entry");
    show();
    await click("Cancel");
    expect(observe).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date("2027-02-03T14:00:00Z"));
    show();
    expect(display).not.toHaveBeenCalled();
  });

  async function holdListRead(filter = "") {
    const response = Promise.withResolvers<Response>();
    const snapshot = Response.json({ entries: saved, total: saved.length });
    const transport = vi.fn(fetch).mockReturnValueOnce(response.promise);
    vi.stubGlobal("fetch", transport);
    if (filter) await search(filter);
    else void client.refetchQueries({ queryKey: ["journal", "entries"] });
    await vi.waitFor(() => expect(transport).toHaveBeenCalled(), { interval: 10 });
    return () => act(async () => {
      response.resolve(snapshot);
      await vi.waitFor(() => expect(client.isFetching({ queryKey: ["journal", "entries"] })).toBe(0), { interval: 10 });
    });
  }

  // TanStack can finish fetching before React renders the list notification.
  const waitForJournalText = (text: string) => vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain(text);
  });

  it.each(["save", "retry"])("refreshes a list reopened before the server confirms a %s", async stage => {
    if (stage === "save") {
      await click("Write Today's Entry");
      await write();
    } else {
      await seed(failedEntry(pending.id));
      await open(0);
    }
    const confirmed = Promise.withResolvers<void>();
    const attempt = startStream(confirmed.promise);
    await click(stage === "save" ? "Save Entry" : "Retry reflection", { expectRefresh: false });
    await act(async () => root.render(null));
    await visit();
    if (stage === "retry") await open(0);

    // A read already in flight at confirmation still has the old list.
    const releaseOld = await holdListRead();
    saved = [pending];
    await act(async () => confirmed.resolve());
    if (stage === "save") await attempt.send({ type: "entry_created", entry: pending });
    await releaseOld();
    await waitForJournalText("Reflection in progress");
    if (stage === "save") await open(0);
    expect(container.textContent).toContain(progress);
    expect(container.textContent).not.toContain("Retry reflection");

    const filter = stage === "save" ? "fictional" : "";
    const releasePending = await holdListRead(filter);
    const aiOutput = reflection("Friend");
    saved = [{ ...pending, generationStatus: "complete", aiOutput }];
    await attempt.send({ type: "done", ...aiOutput });
    await releasePending();
    expect(client.getQueryData(["journal", "entries", "reader", 1, filter, []])).toMatchObject({
      entries: [{ generationStatus: "complete", aiOutput }],
    });
    await waitForJournalText("Pray for Friend");
    await attempt.end();
  });

  it.each(["save", "retry"])("can reopen a saved entry before the %s stream ends", async stage => {
    const { display, show } = displayPilot();
    if (stage === "save") {
      // Seed after setting the pilot clock so the five-minute cache is fresh.
      await seed();
      await click("Write Today's Entry");
      await write();
    } else {
      await seed(failedEntry(pending.id));
      await open(0);
    }
    const attempt = startStream();
    saved = [pending];
    await click(stage === "save" ? "Save Entry" : "Retry reflection", { expectRefresh: false });
    if (stage === "save") await attempt.send({ type: "entry_created", entry: pending });
    await act(async () => root.render(null));
    await visit();
    await waitForJournalText("Reflection in progress");
    expect(titles()).toHaveLength(1);
    await open(0);
    expect(container.textContent).toContain(progress);
    const aiOutput = reflection("Friend");
    saved = [{ ...pending, generationStatus: "complete", aiOutput }];
    await poll();
    expect(container.textContent).toContain("Pray for Friend");
    show();
    expect(display.mock.calls[0][1].body).toBe(JSON.stringify({ visit: "return" }));
    await attempt.send({ type: "done", ...aiOutput });
    await attempt.end();
  });

  it.each([null, "Stop lying."])("shows a positive step with only the applicable correction (%s)", async putOff => {
    const putOn = "Speak truthfully today.";
    const call1 = { ...journalResponses.title, putOffPutOn: [{ putOff, putOn }] };
    await seed({ ...pending, generationStatus: "complete", aiOutput: { call1, call2: null } });
    await open(0);
    const detail = document.querySelector('section[aria-labelledby="entry-title"]')!;
    expect(detail.textContent).toContain(putOn);
    expect(detail.textContent?.includes("Put Off")).toBe(!!putOff);
    if (putOff) expect(detail.textContent).toContain(putOff);
    else expect(detail.textContent?.split("Put On")).toHaveLength(2);
  });

  it.each([false, true])("keeps the preview in the list and shows one title and situation in the detail (mobile %s)", async mobile => {
    viewport.mobile = mobile;
    const { title, oneSentenceSummary, situationSummary } = journalResponses.title;
    await seed({
      ...pending, generationStatus: "complete", aiOutput: { call1: journalResponses.title, call2: null },
    });
    expect(container.querySelector(`#journal-preview-${pending.id}`)?.textContent).toBe(oneSentenceSummary);
    await open(0);
    const detail = document.querySelector(mobile ? '[role="dialog"]' : 'section[aria-labelledby="entry-title"]')!;
    expect(detail.textContent).not.toContain(oneSentenceSummary);
    expect(detail.textContent?.split(title)).toHaveLength(2);
    expect(detail.textContent?.split(situationSummary)).toHaveLength(2);
  });

  it.each([false, true])("opens all four title buttons and restores focus and search after close (mobile %s)", async mobile => {
    viewport.mobile = mobile;
    const entries = ["Trip", "Friend", "School", "Home"].map(id => ({
      ...failedEntry(id), aiOutput: reflection("Weekend " + id), generationStatus: "complete", tags: ["virtue:Patience"],
    }));
    client.setQueryData(["journal", "entries", "reader", 1, "Weekend", []], { entries, total: 4 });
    await search("Weekend");
    expect(titles()).toHaveLength(4);
    for (const [index, entry] of entries.entries()) {
      const title = titles()[index];
      expect(title.tabIndex).toBe(0);
      expect(title.textContent).toBe(entry.aiOutput.call1.title);
      await open(index);
      const heading = document.activeElement;
      expect(heading?.tagName).toBe("H2");
      expect(heading?.textContent).toBe(title.textContent);
      if (mobile) await escape();
      else await click("Close entry");
      await vi.waitFor(() => expect(document.activeElement).toBe(title));
      expect(container.querySelector("input")?.value).toBe("Weekend");
    }
  });

  it("distinguishes an empty search from a new journal and explains the window for older entries", async () => {
    expect(container.textContent).toContain("Start Your First Entry");
    await seed({ ...failedEntry("older"), entryDate: "2022-01-01" });
    expect(container.textContent).toContain("Recent focus · Last 30 days");
    expect(container.textContent).toContain("No entries in the last 30 days.");
    const input = container.querySelector("input")!;
    expect(input.placeholder).toBe("Search titles and entries");
    client.setQueryData(["journal", "entries", "reader", 1, "not found", []], { entries: [], total: 0 });
    await search("not found");
    expect(container.textContent).toContain("No entries match your search.");
    expect(container.textContent).not.toMatch(/first entry|no journal entries yet/i);
    await click("Clear search");
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(titles()).toHaveLength(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([false, true])("returns to the detail on Cancel and search after deleting it (mobile %s)", async mobile => {
    viewport.mobile = mobile;
    await seed({ ...failedEntry("friend"), generationStatus: "complete", aiOutput: reflection("Friend") });
    await open(0);
    await click("Delete Entry");
    await click("Cancel");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Friend"));
    await click("Delete Entry");
    saved = [];
    submit.mockResolvedValueOnce(Response.json({ success: true }));
    await click("Delete Entry");
    await vi.waitFor(() => expect(document.activeElement).toBe(container.querySelector("input")));
    expect(titles()).toHaveLength(0);
  });

  it("returns focus to the selected entry on retry and leaves the reader in search when it completes", async () => {
    await seed(failedEntry("friend"));
    await open(0);
    const retry = Array.from(container.querySelectorAll("button")).find(node => node.textContent?.trim() === "Retry reflection")!;
    retry.focus();
    const attempt = startStream();
    await click("Retry reflection", { expectRefresh: false });
    expect(document.activeElement?.tagName).toBe("H2");
    const input = container.querySelector("input")!;
    input.focus();
    saved = [{ ...failedEntry("friend"), generationStatus: "complete", aiOutput: reflection("Friend") }];
    await attempt.send({ type: "done", ...reflection("Friend") });
    await attempt.end();
    expect(document.activeElement).toBe(input);
  });

  it("keeps the composer and its recovery prompt in front when resizing from a selected desktop entry", async () => {
    await seed(failedEntry("friend"));
    await open(0);
    await click("Write Today's Entry");
    await write();
    viewport.mobile = true;
    await visit();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.activeElement).toBe(editor());
    await escape();
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Resume draft"));
    await click("Resume draft");
    expect(editor().value).toBe(text);
    expect(submit).not.toHaveBeenCalled();
  });

  it("refreshes the 30-day window as soon as the first entry is saved, before its reflection arrives", async () => {
    await click("Start Your First Entry");
    await write();
    const attempt = startStream();
    await click("Save Entry", { expectRefresh: false });
    saved = [pending];
    await attempt.send({ type: "entry_created", entry: pending });
    await vi.waitFor(() => expect(container.textContent).toContain("No recurring patterns detected yet."));
    expect(container.textContent).not.toMatch(/first entry|No entries in the last 30 days/iu);
    await attempt.send({ type: "done", ...reflection("Friend") });
    await attempt.end();
  });

  it.each(["body", "title"])("shows the first matching %s in an existing search before the stream ends", async field => {
    const query = field === "body" ? "fictional" : "Friend";
    client.setQueryData(["journal", "entries", "reader", 1, query, []], { entries: [], total: 0 });
    await search(query);
    expect(container.textContent).toContain("No entries match your search.");
    await click("Write Today's Entry");
    await write();
    const attempt = startStream();
    await click("Save Entry", { expectRefresh: false });
    if (field === "body") saved = [pending];
    await attempt.send({ type: "entry_created", entry: pending });
    if (field === "title") {
      const call1 = reflection("Friend").call1;
      saved = [{ ...pending, aiOutput: { call1, call2: null } }];
      await attempt.send({ type: "call1a_complete", call1a: call1 });
    }
    await click("Close entry");
    await vi.waitFor(() => expect(titles()).toHaveLength(1));
    expect(container.textContent).not.toContain("No entries match your search.");
    expect(container.querySelector("input")?.value).toBe(query);
    await attempt.send({ type: "done", ...reflection("Friend") });
    await attempt.end();
  });

  it.each([true, false])("separates simultaneous reflections and opens the completed one on request (first ends first %s)", async first => {
    const a = failedEntry("friend");
    const b = failedEntry("trip");
    await seed(a, b);
    await open(0);
    const one = startStream();
    await click("Retry reflection", { expectRefresh: false });
    await one.send({ type: "call1a_complete", call1a: reflection("Friend").call1 });
    await open(1);
    const two = startStream();
    await click("Retry reflection", { expectRefresh: false });
    await two.send({ type: "progress", message: "Preparing trip reflection" });
    await open(0);
    expect(container.textContent).toContain("Friend");
    await open(1);
    const finishFriend = async () => {
      saved = [{ ...a, aiOutput: reflection("Friend"), generationStatus: "complete" }, saved[1]];
      await one.send({ type: "done", ...reflection("Friend") });
      await one.end();
    };
    const finishTrip = async () => {
      saved = [saved[0], { ...b, aiOutput: reflection("Trip"), generationStatus: "complete" }];
      await two.send({ type: "done", ...reflection("Trip") });
      await two.end();
    };
    if (first) {
      await finishFriend();
      expect(container.textContent).toContain("Preparing trip reflection");
      await finishTrip();
    } else {
      await finishTrip();
      await finishFriend();
    }
    expect(container.textContent).toContain("Reflection ready for Friend");
    expect(container.textContent).toContain("Pray for Trip");
    expect(container.textContent).not.toContain("Pray for Friend");
    await click("View entry");
    expect(container.textContent).toContain("Pray for Friend");
    expect(container.textContent).not.toContain("Pray for Trip");
    expect(container.textContent).not.toContain("Reflection ready for");
  });

  it("lets a reader return to a new pending entry before it appears in a list", async () => {
    const other = { ...failedEntry("trip"), generationStatus: "complete", aiOutput: reflection("Trip") };
    await seed(other);
    await click("Write Today's Entry");
    await write();
    const one = startStream();
    await click("Save Entry", { expectRefresh: false });
    await one.send({ type: "entry_created", entry: pending });
    await open(0);
    expect(container.textContent).toContain("Pray for Trip");
    await click("View entry");
    expect(container.textContent).toContain(text);
    expect(container.textContent).toContain("Preparing your reflection");
    await one.send({ type: "done", ...reflection("Friend") });
    await one.end();
    expect(container.textContent).toContain("Pray for Friend");
    expect(container.textContent).not.toContain("Reflection ready for");
  });

  it("keeps a background error off the selected entry and ignores its stream after retry", async () => {
    const other = { ...failedEntry("trip"), generationStatus: "complete", aiOutput: reflection("Trip") };
    await seed(other);
    await click("Write Today's Entry");
    await write();
    const one = startStream();
    await click("Save Entry", { expectRefresh: false });
    await one.send({ type: "entry_created", entry: pending });
    await one.send({ type: "call1b_complete", call1b: journalResponses.heartReflection });
    await open(0);
    await one.send({ type: "error", message: "Save failed for Friend" });
    expect(container.textContent).toContain("Pray for Trip");
    expect(container.textContent).not.toContain("Save failed for Friend");
    await click("View entry");
    expect(container.textContent).toContain("Save failed for Friend");
    const retry = startStream();
    await click("Retry reflection", { expectRefresh: false });
    await retry.send({ type: "progress", message: "Retrying this reflection" });
    await one.send({ type: "done", ...reflection("Expired") });
    await one.end();
    expect(container.textContent).not.toContain(journalResponses.heartReflection.heartReflection[0]);
    expect(container.textContent).not.toContain("Expired");
    expect(container.textContent).toContain("Retrying this reflection");
    await retry.send({ type: "done", ...reflection("Friend") });
    await retry.end();
    expect(container.textContent).toContain("Pray for Friend");
  });

  it.each(["partial", "complete"])("uses a newer %s reflection from another tab after a local failure", async generationStatus => {
    const a = { ...failedEntry("friend"), updatedAt: "2026-12-14T10:00:00Z" };
    const b = failedEntry("trip");
    await seed(a, b);
    await open(0);
    submit.mockResolvedValueOnce(stream({ type: "error", message: "Try again" }));
    await click("Retry reflection");
    await open(1);
    saved = [{ ...a, generationStatus, aiOutput: reflection("Friend"), updatedAt: "2026-12-15T10:00:00Z" }, b];
    submit.mockResolvedValueOnce(stream({ type: "error", message: "Try again" }));
    await click("Retry reflection");
    await open(0);
    expect(container.textContent).toContain("Pray for Friend");
    expect(container.textContent?.includes("Retry reflection")).toBe(generationStatus === "partial");
  });

  it.each(["first", "later"])("keeps a partial receipt through an old read but follows a retry on the %s refresh", async timing => {
    const entry = failedEntry("friend");
    await seed(entry);
    await open(0);
    const one = startStream();
    await click("Retry reflection", { expectRefresh: false });
    const transport = fetch;
    const delayed = Promise.withResolvers<Response>();
    let requests = 0;
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) => {
      if (url.includes("search=friend") && ++requests === 1) return delayed.promise;
      return transport(url, options);
    });
    await act(async () => {
      const input = container.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "friend");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(requests).toBe(1));
    const aiOutput = reflection("Friend");
    await one.send({ type: "done", ...aiOutput, partial: true });
    expect(container.textContent).toContain("Pray for Friend");
    // The server has committed the suggestions but has not closed the stream.
    const working = { ...entry, generationStatus: "pending" };
    await act(async () => {
      delayed.resolve(Response.json({ entries: [working] }));
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(container.textContent).toContain("Pray for Friend");
    expect(container.textContent).toContain("Retry reflection");
    saved = [{ ...entry, aiOutput, generationStatus: timing === "first" ? "pending" : "partial" }];
    await one.end();
    await act(async () => {
      await vi.waitFor(() => expect(requests).toBe(2), { interval: 10 });
      if (timing === "later") {
        saved = [{ ...working, aiOutput }];
        await client.invalidateQueries({ queryKey: ["journal", "entries"] });
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain(progress);
    expect(container.textContent).toContain("Pray for Friend");
    expect(container.textContent).not.toContain("Retry reflection");
  });

  it.each(["delete", "partial", "disconnect"])("ignores an earlier first search result after %s", async outcome => {
    const a = failedEntry("friend");
    await seed(a);
    await open(0);
    const transport = fetch;
    const delayed = Promise.withResolvers<Response>();
    let first: AbortSignal | null | undefined;
    let requests = 0;
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) => {
      if (url.includes("search=friend") && ++requests === 1) {
        first = options?.signal;
        return delayed.promise;
      }
      return transport(url, options);
    });
    await act(async () => {
      const input = container.querySelector("input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "friend");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(first).toBeDefined());
    const aiOutput = reflection("Friend");
    if (outcome === "delete") {
      saved = [];
      submit.mockResolvedValueOnce(Response.json({ success: true }));
      await click("Delete Entry");
      await click("Delete Entry");
    } else {
      const partial = outcome === "partial";
      saved = [{ ...a, aiOutput, generationStatus: partial ? "partial" : "complete" }];
      submit.mockResolvedValueOnce(partial
        ? stream({ type: "done", ...aiOutput, partial })
        : stream({ type: "call1a_complete", call1a: aiOutput.call1 }));
      await click("Retry reflection", { expectRefresh: false });
    }
    await act(async () => {
      delayed.resolve(Response.json({ entries: [a] }));
      await new Promise(resolve => setTimeout(resolve, 15));
    });
    expect(first?.aborted).toBe(true);
    if (outcome === "delete") expect(container.textContent).not.toContain(a.entryText);
    else expect(container.textContent).toContain("Pray for Friend");
  });

  it("keeps a dismissed mobile reflection closed and offers View entry after completion", async () => {
    const { observe, display, show } = displayPilot();
    viewport.mobile = true;
    await seed(failedEntry("friend"));
    const one = startStream();
    await click("Retry");
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await escape();
    await one.send({ type: "done", ...reflection("Friend") });
    await one.end();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).not.toContain("Pray for Friend");
    expect(observe).not.toHaveBeenCalled();
    await click("View entry");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Pray for Friend");
    show();
    expect(display.mock.calls[0][1].body).toBe(JSON.stringify({ visit: "return" }));
  });

  it("keeps checking an interrupted off-list reflection when another entry is open", async () => {
    const b = { ...failedEntry("trip"), generationStatus: "complete", aiOutput: reflection("Trip") };
    await seed(b);
    await click("Write Today's Entry");
    await write();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: pending, replayed: true }));
    await click("Save Entry");
    await open(0);
    detail = { ...pending, generationStatus: "complete", aiOutput: reflection("Friend") };
    await poll();
    expect(container.textContent).toContain("Pray for Trip");
    await click("View entry");
    expect(container.textContent).toContain("Pray for Friend");
  });

  it("shares only the confirmed suggestion after a disconnected preview and retry", async () => {
    const entry = { ...pending, generationStatus: "partial", aiOutput: { call1: journalResponses.title, call2: null } };
    const prayer = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST"
      ? Response.json({ id: "saved" }) : Response.json([]));
    const transport = fetch;
    vi.stubGlobal("fetch", (url: string, options?: RequestInit) =>
      url.startsWith("/api/prayer-tracker/requests") ? prayer(url, options) : transport(url, options));
    client.setQueryData(["household", "status", "reader"], { hasHousehold: true });
    await seed(entry);
    await open(0);
    const one = startStream();
    await click("Retry reflection", { expectRefresh: false });
    await one.send({ type: "call2_complete", call2: reflection("Preview").call2 });
    const add = () => Array.from(container.querySelectorAll("button")).find(b => b.textContent === "Add to household");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(add()?.disabled ?? true).toBe(true);
    const reads = scopes.length;
    await one.end();
    await act(async () => waitForRefresh(reads));
    expect(container.textContent).not.toContain("Pray for Preview");
    saved = [{ ...entry, generationStatus: "complete", aiOutput: reflection("Friend") }];
    submit.mockResolvedValueOnce(stream({ type: "done", ...reflection("Friend") }));
    await click("Retry reflection");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(add()?.disabled).toBe(false);
    await click("Add to household");
    const posts = prayer.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0][1]?.body))).toEqual({
      requestText: "Pray for Friend", notes: "Remember Friend.", linkedScripture: null,
      linkedToFamily: "household", linkedJournalEntryId: entry.id,
    });
  });

  it("reuses the receipt after editing, reloading and undoing an accidental change", async () => {
    await click("Write Today's Entry");
    await write();
    submit.mockRejectedValueOnce(new TypeError("Lost receipt"));
    await click("Save Entry", { expectRefresh: false });
    await write(text + "a");
    await act(async () => root.render(null));
    await visit();
    await click("Resume draft");
    await write();
    submit.mockRejectedValueOnce(new TypeError("Lost receipt"));
    await click("Save Entry", { expectRefresh: false });
    expect(submit.mock.calls[1][1]?.body).toBe(submit.mock.calls[0][1]?.body);
  });

  it("keeps writing after a missing receipt and recognizes a replayed complete entry", async () => {
    await click("Write Today's Entry");
    await write();
    submit.mockResolvedValueOnce(stream({ type: "entry_created", entry: {} }));
    await click("Save Entry", { expectRefresh: false });
    expect(editor().value).toBe(text);
    expect(document.activeElement?.getAttribute("role")).toBe("alert");
    expect(document.activeElement?.textContent).toContain("We couldn’t confirm the save.");
    const { draftId } = JSON.parse(String(submit.mock.calls[0][1]?.body));
    submit.mockResolvedValueOnce(stream({
      type: "entry_created",
      replayed: true,
      entry: { id: draftId, entryText: text, entryDate: "2026-12-14", tags: [], generationStatus: "complete" },
    }));
    await click("Save Entry");
    expect(editor()).toBeNull();
    expect(container.textContent).toContain(text);
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain("Resume draft");
  });

  it("keeps newer edits after a delayed receipt and sends them with a new ID only on Save", async () => {
    const pending = Promise.withResolvers<Response>();
    submit.mockReturnValueOnce(pending.promise);
    await click("Write Today's Entry");
    await write();
    await click("Save Entry", { expectRefresh: false });
    const { draftId } = JSON.parse(String(submit.mock.calls[0][1]?.body));
    await act(async () => root.render(null));
    await visit();
    await click("Resume draft");
    const revised = text + "An additional sentence.";
    await write(revised);
    await act(async () => pending.resolve(stream(
      { type: "entry_created", entry: { id: draftId, entryText: text, entryDate: "2026-12-14", tags: [] } },
      { type: "error", message: "Provider unavailable" },
    )));
    expect(editor().value).toBe(revised);
    expect(submit).toHaveBeenCalledTimes(1);
    submit.mockRejectedValueOnce(new TypeError("Offline"));
    await click("Save Entry", { expectRefresh: false });
    const second = JSON.parse(String(submit.mock.calls[1][1]?.body));
    expect(second.entryText).toBe(revised);
    expect(second.draftId).toEqual(expect.any(String));
    expect(second.draftId).not.toBe(draftId);
  });
});

it("keeps saved safety notices and prayer suggestions when a retry disconnects after the overview", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const entry = {
    id: "partial", entryDate: "2026-11-20", entryText: "A saved entry.", tags: [],
    generationStatus: "partial", aiOutput: {
      call1: { ...journalResponses.title, ...journalResponses.scripture, safetyFlags: ["URGENT_MEDICAL_EMERGENCY"] },
      call2: journalResponses.suggestedPrayerRequests,
    },
  };
  const entries = { entries: [entry], page: 1, totalPages: 1, total: 1 };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["journal", "entries", "reader", 1, "", []], entries);
  client.setQueryData(["household", "status", "reader"], { hasHousehold: true });
  client.setQueryData(["journal", "focus", "reader"], { entriesAnalyzed: 0 });
  const overview = { ...journalResponses.title, title: "Replayed overview" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/partial/reprocess")) {
      return new Response(JSON.stringify({ type: "call1a_complete", call1a: overview }) + "\n");
    }
    if (url.startsWith("/api/journal/entries?")) return Response.json(entries);
    throw new Error(`Unexpected request: ${url}`);
  }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><JournalPage /></QueryClientProvider>));
    const retry = Array.from(container.querySelectorAll("button")).find(button => button.textContent?.trim() === "Retry");
    expect(retry).toBeDefined();
    await act(async () => {
      retry!.click();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/journal/entries?"), expect.any(Object)
      ), { interval: 10 });
    });
    expect(container.textContent).toContain("Generation stopped before it finished");
    expect(container.textContent).toContain("Replayed overview");
    expect(container.textContent).toContain("Possible medical emergency noted");
    expect(container.textContent).toContain(journalResponses.suggestedPrayerRequests.suggestedPrayerRequests[0].title);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});
