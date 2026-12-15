// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalHeaders } from "@/lib/journal-draft";

import { LogsSection } from "./LogsSection";

vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { $id: "user-1" }, refresh: async () => true, draftGeneration: null }),
}));

const longEntry = "  We had a long talk.\n".repeat(80);
const connection = "  We talked about grace.\n ";
const pendingMessage = "Your entry was saved. Your reflection is still in progress.";
const logsURL = "/api/kids-discipleship/logs?memberId=child-1";

const partialCall1 = {
  summary: "A shepherding summary.",
  whatMightBeGoingOnInTheHeart: ["A desire for approval may be involved."],
  gospelConnectionSuggestion: {
    ageAppropriatePhrase: "Jesus loves us before we perform.",
    scriptureToShare: "Romans 5:8",
    explanation: "Christ loved us while we were sinners.",
  },
  parentShepherdingNextSteps: ["Affirm grace rather than performance."],
  recommendedResources: [
    {
      title: "Parenting: 14 Gospel Principles That Can Radically Change Your Family",
      author: "Paul David Tripp",
      whyItFits: "It helps parents apply gospel grace to everyday shepherding.",
    },
  ],
  scripture: [
    {
      reference: "Romans 5:8",
      whyItApplies: "God's love rests on Christ, not performance.",
    },
  ],
  encouragementForParent: "Keep pointing to Christ's finished work.",
  safetyFlags: [],
};

const partialLog = {
  id: "log-1",
  entryDate: "2026-08-15T12:00:00.000Z",
  entryText: "A saved parenting moment whose second generation call failed.",
  category: "NURTURE" as const,
  gospelConnection: null,
  tags: ["school"],
  createdAt: "2026-08-15T12:00:00.000Z",
  aiOutput: {
    call1: partialCall1,
    call2: null,
  },
};

describe("LogsSection recovery", () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Provider unavailable" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        })
      )
    );
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity },
      },
    });
    queryClient.setQueryData(
      ["kids-discipleship", "logs", "child-1"],
      {
        logs: [partialLog],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      }
    );

    await showChild("child-1");
  });

  async function showChild(memberId: string) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <LogsSection
            key={memberId}
            userId="user-1"
            memberId={memberId}
            childName={memberId === "child-1" ? "Sam" : "Morgan"}
          />
        </QueryClientProvider>
      );
    });
  }

  afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    window.sessionStorage.clear();
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function click(label: string) {
    const scope = Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) ?? container;
    const button = Array.from(scope.querySelectorAll("button")).find(node => node.textContent?.trim() === label);
    expect(button, label).toBeDefined();
    await act(async () => {
      button!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const editor = (id: string) => document.querySelector<HTMLTextAreaElement>(`#${id}`)!;

  async function write(id: string, text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor(id), text);
      editor(id).dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function poll() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }

  it("offers the right child’s log after Escape and remount without publishing any fields", { timeout: 10_000 }, async () => {
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2"], { logs: [] });
    await click("New Log");
    await click("Admonition");
    await write("entryText", longEntry);
    await write("gospelConnection", connection);
    expect(document.body.textContent).toContain("Draft saved on this device");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(editor("entryText")).toBeNull();
    expect(container.textContent).toContain("Resume Sam’s log?");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Resume draft"));
    await showChild("child-2");
    expect(container.textContent).not.toContain("Resume draft");
    await click("New Log");
    expect(editor("entryText").value).toBe("");
    expect(editor("gospelConnection").value).toBe("");
    await showChild("child-1");
    await click("Resume draft");
    expect(document.activeElement).toBe(editor("entryText"));
    expect(editor("entryText").value).toBe(longEntry);
    expect(editor("gospelConnection").value).toBe(connection);
    expect(document.querySelector('[role="dialog"] [aria-pressed="true"]')?.textContent).toBe("Admonition");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps unconfirmed saves editable and reuses the draft ID to recover the stored reflection", async () => {
    const entry = { ...partialLog, entryText: longEntry, aiOutput: { call1: partialCall1, call2: {} } };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "entry_created", entry: {} })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "entry_created", entry, replayed: true })));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(document.body.textContent).toContain("We couldn’t confirm"));
    expect(editor("entryText").disabled).toBe(false);
    expect(editor("entryText").value).toBe(longEntry);
    await click("Admonition");
    await write("gospelConnection", "Accidental change");
    await click("Close log");
    await click("Resume draft");
    await write("gospelConnection", "");
    await click("Nurture");
    await click("Save Log");
    await vi.waitFor(() => expect(container.textContent).toContain(partialCall1.summary));
    expect(container.textContent).not.toContain("Resume draft");
    const [first, retry] = vi.mocked(fetch).mock.calls;
    expect(JSON.parse(String(first[1]?.body))).toMatchObject({
      draftId: expect.any(String), memberId: "child-1", entryText: longEntry,
    });
    expect(retry[1]?.body).toBe(first[1]?.body);
  });

  it("warns before closing with blocked storage and discards only after confirmation", async () => {
    vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    await click("New Log");
    await write("entryText", longEntry);
    expect(document.body.textContent).toContain("We couldn’t save this draft. Keep this page open.");
    await click("Close log");
    await click("Keep editing");
    expect(editor("entryText").value).toBe(longEntry);
    await write("gospelConnection", connection);
    expect(editor("gospelConnection").value).toBe(connection);
    await click("Close log");
    await click("Discard draft");
    expect(editor("entryText")).toBeNull();
    expect(container.textContent).not.toContain("Resume draft");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears the acknowledged draft when generation breaks and retries just the reflection", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response([
      JSON.stringify({ type: "entry_created", entry: { id: "confirmed" } }),
      JSON.stringify({ type: "error", message: "Reflection interrupted" }),
    ].join("\n")));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(container.textContent).toContain("Reflection interrupted"));
    expect(container.textContent).toContain("Your entry was saved. We couldn’t finish the reflection.");
    expect(container.textContent).not.toContain("Resume draft");
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({
      type: "done", entry: { id: "confirmed" }, call1: partialCall1, call2: {},
    })));
    await click("Retry reflection");
    await vi.waitFor(() => expect(container.textContent).toContain(partialCall1.summary));
    const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts.map(([url]) => url)).toEqual([
      "/api/kids-discipleship/logs", "/api/kids-discipleship/logs/confirmed/reprocess",
    ]);
    await click("New Log");
    expect(editor("entryText").value).toBe("");
  });

  it("shows the stored reflection if the final stream event was lost", async () => {
    const entry = { ...partialLog, id: "confirmed", entryText: longEntry, aiOutput: { call1: partialCall1, call2: {} } };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "entry_created", entry: { id: entry.id } })))
      .mockResolvedValueOnce(Response.json({ logs: [entry] }));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(container.textContent).toContain(partialCall1.summary));
    expect(container.textContent).not.toContain("Retry reflection");
  });

  it("follows a pending replay by ID outside the first page until the reflection completes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const entry = { ...partialLog, id: "replayed", entryText: longEntry, generationStatus: "pending" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "entry_created", replayed: true, entry })))
      .mockResolvedValueOnce(Response.json({ logs: [] }))
      .mockResolvedValueOnce(Response.json({ log: { ...entry, tags: ["reading-detail"], aiOutput: null } }))
      .mockResolvedValueOnce(Response.json({ logs: [] }))
      .mockResolvedValueOnce(Response.json({ log: {
        ...entry, generationStatus: "complete", tags: ["reflection-ready"], aiOutput: { call1: partialCall1, call2: {} },
      } }));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(container.textContent).toContain("reading-detail"));
    expect(container.textContent).toContain(pendingMessage);
    expect(container.textContent).toContain(partialCall1.summary);
    expect(container.textContent).not.toContain("Resume draft");
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("reflection-ready"));
    expect(container.textContent).not.toContain(pendingMessage);
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    const detail = "/api/kids-discipleship/logs/replayed";
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      "/api/kids-discipleship/logs", logsURL, detail, logsURL, detail,
    ]);
    const headers = await journalHeaders("user-1");
    for (const [, options] of vi.mocked(fetch).mock.calls) expect(options?.headers).toEqual(headers);
  });

  it("polls pending rows on reload and offers Retry only on a terminal failure", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pending = { ...partialLog, generationStatus: "pending", aiOutput: null };
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2"], { logs: [pending] });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ logs: [{ ...pending, generationStatus: "failed" }] }));
    await showChild("child-2");
    expect(container.textContent).toContain(pendingMessage);
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.querySelector<HTMLButtonElement>('button[title="Delete log"]')?.disabled).toBe(true);
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("Retry reflection"));
    expect(container.textContent).not.toContain(pendingMessage);
    await poll();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps a busy retry unavailable through a failed check until a terminal partial result", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({
        error: "Reflection already in progress.", generationStatus: "pending",
      }, { status: 409 }))
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(Response.json({ logs: [{ ...partialLog, generationStatus: "pending" }] }))
      .mockResolvedValueOnce(Response.json({ logs: [{ ...partialLog, generationStatus: "partial" }] }));
    await click("Retry reflection");
    await vi.waitFor(() => expect(container.textContent).toContain("We couldn’t check the reflection yet"));
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain(pendingMessage));
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("Retry reflection"));
    expect(container.textContent).not.toContain("already in progress");
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("drops the replay card if the pending log was deleted", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({
        type: "entry_created", replayed: true,
        entry: { id: "removed", generationStatus: "pending", entryText: longEntry },
      })))
      .mockResolvedValueOnce(Response.json({ logs: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/kids-discipleship/logs/removed", expect.any(Object)));
    await vi.waitFor(() => expect(container.textContent).toContain("No logs yet"));
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain(longEntry);
  });

  it("retains a successful retry when its follow-up GET fails", async () => {
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2"], {
      logs: [{ ...partialLog, generationStatus: "partial" }],
    });
    await showChild("child-2");
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({
        type: "done", entry: { id: partialLog.id, tags: ["retry-complete"] }, call1: partialCall1, call2: {},
      })))
      .mockRejectedValueOnce(new Error("Offline"));
    await click("Retry reflection");
    await vi.waitFor(() => expect(container.textContent).toContain("retry-complete"));
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain("We couldn’t finish");
  });

  it("keeps the saved partial reflection when retry fails", async () => {
    await click("Retry reflection");

    await vi.waitFor(() => expect(container.textContent).toContain("Provider unavailable"));
    expect(container.textContent).toContain("Shepherding Reflection");
    expect(container.textContent).toContain("Shepherding reflection incomplete");
  });

  it("waits for the saved reflection after a retry stream drops before the final stage", async () => {
    const refreshed = Promise.withResolvers<Response>();
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "progress", message: "Finishing reflection" })))
      .mockReturnValueOnce(refreshed.promise);
    await click("Retry reflection");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(logsURL, expect.any(Object)));
    expect(container.textContent).not.toContain("Retry reflection");
    await act(async () => {
      refreshed.resolve(Response.json({
        logs: [{ ...partialLog, tags: ["recovered"], aiOutput: { call1: partialCall1, call2: {} } }],
      }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => expect(container.textContent).toContain("recovered"));
    expect(container.textContent).not.toContain("Retry reflection");
    expect(container.textContent).not.toContain("Generation stopped");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps a newly checkpointed reflection when the next stage of a retry fails", async () => {
    const logsKey = ["kids-discipleship", "logs", "child-1"];
    await act(async () => {
      queryClient.setQueryData(logsKey, {
        logs: [{ ...partialLog, aiOutput: null }], total: 1, page: 1, limit: 50, totalPages: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    vi.mocked(fetch).mockResolvedValueOnce(new Response([
      JSON.stringify({ type: "call1_complete", call1: partialCall1 }),
      JSON.stringify({ type: "error", message: "Suggestions unavailable" }),
    ].join("\n")));

    await click("Retry reflection");

    await vi.waitFor(() => expect(container.textContent).toContain("Suggestions unavailable"));
    expect(queryClient.getQueryData(logsKey)).toMatchObject({
      logs: [{ aiOutput: { call1: partialCall1, call2: null } }],
    });
    expect(container.textContent).toContain("Retry reflection");
  });
});
