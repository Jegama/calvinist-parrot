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

import KidsDiscipleshipPage from "../page";
import { LogsSection } from "./LogsSection";

vi.mock("./AnnualPlanSection", () => ({ AnnualPlanSection: () => null }));
vi.mock("./MonthlyVisionSection", () => ({ MonthlyVisionSection: () => null }));
vi.mock("./MonthlyReviewSection", () => ({ MonthlyReviewSection: () => "Monthly review" }));
vi.mock("./PrayerFocusSection", () => ({ PrayerFocusSection: () => "Prayer focus" }));
vi.mock("@/hooks/use-chat-list", () => ({ useChatSession: () => ({ suspended: false }) }));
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
      ["kids-discipleship", "logs", "child-1", "user-1"],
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

  async function showChild(memberId: string, userId = "user-1") {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <LogsSection
            key={userId + memberId}
            userId={userId}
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

  const reviewedLogKey = ["kids-discipleship", "logs", "child-1", "user-1"];
  const suggestions = { circumstance: [], heartIssue: ["Dishonesty", "Anger"], virtue: [], developmentalArea: [] };

  async function seedTagReview() {
    const log = {
      ...partialLog, revision: "revision-2", category: "ADMONITION", generationStatus: "complete",
      entryText: "He lied and then admitted it.", tags: suggestions.heartIssue,
      aiOutput: { call1: partialCall1, call2: { tags: suggestions, tagReviewVersion: 0 } },
    };
    await act(async () => {
      queryClient.setQueryData(reviewedLogKey, { logs: [log], total: 1, page: 1, limit: 20, totalPages: 1 });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    return log;
  }

  it("allows correcting and clearing suggestions, refreshes the monthly review and leaves the reflection intact", async () => {
    await seedTagReview();
    const focusKey = ["kids-discipleship", "prayer-focus", "child-1"];
    queryClient.setQueryData(focusKey, { stats: {} });
    const tags = { ...suggestions, heartIssue: ["Dishonesty"], virtue: ["Honesty"] };
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ tags, tagReviewVersion: 1 }));
    await click("Review tags");
    await click("Anger");
    await click("Honesty");
    await click("Save tags");
    await vi.waitFor(() => expect(container.textContent).toContain("Edit tags"));
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Edit tags"));
    expect(fetch).toHaveBeenCalledWith("/api/kids-discipleship/logs/log-1", {
      method: "PATCH", headers: { ...await journalHeaders("user-1"), "x-parrot-log-revision": "revision-2" },
      body: JSON.stringify({ tags, tagReviewVersion: 0 }),
    });
    expect(queryClient.getQueryState(focusKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(reviewedLogKey)).toMatchObject({ logs: [{
      tags: ["Dishonesty", "Honesty"], aiOutput: { call1: partialCall1, call2: { tags, tagReviewVersion: 1 } },
    }] });
    expect(container.textContent).not.toContain("Awaiting review");
    await click("Edit tags");
    await click("Dishonesty");
    await click("Honesty");
    const empty = { ...tags, heartIssue: [], virtue: [] };
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ tags: empty, tagReviewVersion: 2 }));
    await click("Save tags");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Edit tags"));
    expect(queryClient.getQueryData(reviewedLogKey)).toMatchObject({ logs: [{ tags: [], aiOutput: { call2: { tagReviewVersion: 2 } } }] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the review editable on a failed save and lets the parent cancel without changing the log", async () => {
    const original = await seedTagReview();
    await click("Review tags");
    await click("Anger");
    await click("Save tags");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("Provider unavailable"));
    await click("Cancel");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Review tags"));
    expect(queryClient.getQueryData(reviewedLogKey)).toMatchObject({ logs: [original] });
  });

  it("finds pending reviews beyond the first page of logs and clears the queue after saving", async () => {
    const log = await seedTagReview();
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ logs: [partialLog], totalPages: 2 }))
      .mockResolvedValueOnce(Response.json({ logs: [{ ...log, id: "log-2" }], totalPages: 2 }));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: reviewedLogKey }); });
    expect(fetch).toHaveBeenCalledWith(logsURL + "&page=2", expect.anything());
    const tab = Array.from(container.querySelectorAll('[role="tab"]')).find(el => el.textContent === "Review tags (1)")!;
    await act(async () => tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(container.textContent).not.toContain(partialLog.entryText);
    expect(container.textContent).toContain(log.entryText);
    await click("Review tags");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ tags: suggestions, tagReviewVersion: 1 }));
    await click("Save tags");
    await vi.waitFor(() => expect(container.textContent).toContain("All tags reviewed."));
    await vi.waitFor(() => expect(document.activeElement === tab).toBe(true));
  });

  it("returns focus to the selected review tab with the remaining count after a save removes the card", async () => {
    const log = await seedTagReview();
    await act(async () => {
      queryClient.setQueryData(reviewedLogKey, {
        logs: [log, { ...log, id: "log-2" }], total: 2, page: 1, limit: 20, totalPages: 1,
      });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const tab = Array.from(container.querySelectorAll('[role="tab"]')).find(el => el.textContent === "Review tags (2)")!;
    await act(async () => tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    await click("Review tags");
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ tags: suggestions, tagReviewVersion: 1 }));
    await click("Save tags");
    await vi.waitFor(() => expect(tab.textContent).toBe("Review tags (1)"));
    await vi.waitFor(() => expect(document.activeElement === tab).toBe(true));
  });

  it("opens a new log on the visible heading without adding a tab stop", async () => {
    await click("New Log");
    const title = document.querySelector('[role="dialog"] h2')!;
    expect(title.textContent).toContain("Log a Parenting Moment");
    expect(title.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(title);
  });

  it("shows the household audience and counts only What happened for log word limits", async () => {
    await click("New Log");
    const dialog = document.querySelector('[role="dialog"]')!;
    const save = Array.from(dialog.querySelectorAll("button")).find(node => node.textContent?.trim() === "Save Log")!;
    expect(dialog.textContent).toContain("15–2,000 words");
    expect(dialog.textContent).toContain("Everyone in your household can read this log.");
    await write("gospelConnection", connection);
    for (const [count, message] of [[14, "Add 1 more word"], [15, ""], [2001, "Remove 1 word"], [2000, ""]] as const) {
      const words = "  two-words!\n\t".repeat(count);
      await write("entryText", words);
      expect(save.disabled).toBe(!!message);
      expect(editor("entryText").disabled).toBe(false);
      expect(editor("entryText").value).toBe(words);
      if (message) expect(dialog.textContent).toContain(message);
      else expect(dialog.textContent).not.toMatch(/Add \d+ more words?|Remove \d+ words?/);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the focused writing field in the log’s scroll area when the available height shrinks", async () => {
    const observers = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly resize: () => void) {}
      observe(element: Element) { observers.set(element, this.resize); }
      disconnect() {
        for (const [element, resize] of observers) if (resize === this.resize) observers.delete(element);
      }
    });
    await click("New Log");
    const entry = editor("entryText");
    const gospel = editor("gospelConnection");
    const panel = entry.closest<HTMLElement>(".overflow-y-auto")!;
    const resize = () => observers.get(panel)?.();
    await write("entryText", "word ".repeat(14));
    entry.focus();
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 90, 320, 220));
    vi.spyOn(entry, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 350, 280, 128));
    resize();
    expect(panel.scrollTop).toBeGreaterThanOrEqual(168);
    expect(document.activeElement).toBe(entry);
    const first = panel.scrollTop;
    gospel.focus();
    vi.spyOn(gospel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 70, 280, 80));
    resize();
    expect(panel.scrollTop).toBeLessThanOrEqual(first - 20);
    expect(document.activeElement).toBe(gospel);
    const second = panel.scrollTop;
    panel.querySelector("button")!.focus();
    resize();
    expect(panel.scrollTop).toBe(second);
    await click("Close log");
    expect(observers.has(panel)).toBe(false);
  });

  async function poll() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }

  const roster = { space: { members: [{ id: "child-1", displayName: "Sam", isChild: true }] } };

  async function visitHeritage(hasLogs: boolean | undefined, hasMonthlyVision = false) {
    await act(async () => root.render(null));
    queryClient.clear();
    vi.stubGlobal("scrollTo", vi.fn());
    if (hasLogs !== undefined) {
      queryClient.setQueryData(["kids-discipleship", "progression", "user-1", "child-1"], {
        hasAnnualPlan: true, hasMonthlyVision, hasLogs,
      });
    }
    await act(async () => {
      root.render(<QueryClientProvider client={queryClient}><KidsDiscipleshipPage /></QueryClientProvider>);
    });
  }

  it("keeps the first confirmed log when the setup check fails during recovery", async () => {
    await click("New Log");
    await write("entryText", longEntry);
    await click("Close log");
    const pending = { ...partialLog, entryText: longEntry, generationStatus: "pending", aiOutput: null };
    let saved = false;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (String(url).includes("/spaces")) return Response.json(roster);
      if (String(url).includes("progression-state")) return new Response(null, { status: 503 });
      if (options?.method === "POST") {
        saved = true;
        return new Response(JSON.stringify({ type: "entry_created", entry: pending }));
      }
      return Response.json({ logs: saved ? [pending] : [] });
    });
    await visitHeritage(undefined);
    await vi.waitFor(() => expect(container.textContent).toContain("Resume Sam’s log?"));
    await click("Resume draft");
    await click("Save Log");
    const key = ["kids-discipleship", "progression", "user-1", "child-1"];
    await vi.waitFor(() => expect(queryClient.getQueryState(key)?.fetchStatus).toBe("idle"));
    await vi.waitFor(() => expect(container.textContent).toContain(pendingMessage));
    expect(queryClient.getQueryData(key)).toMatchObject({ hasLogs: true });
    expect(container.textContent).not.toContain("New Log");
  });

  it("keeps a completed retry when an earlier log list arrives after a child switch", async () => {
    const logsKey = ["kids-discipleship", "logs", "child-1", "user-1"];
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2", "user-1"], { logs: [] });
    const retry = Promise.withResolvers<Response>();
    const list = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(retry.promise).mockReturnValueOnce(list.promise);
    await click("Retry reflection");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const refresh = queryClient.invalidateQueries({ queryKey: logsKey });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await showChild("child-2");
    retry.resolve(new Response(JSON.stringify({
      type: "done", entry: { id: partialLog.id }, call1: partialCall1, call2: {},
    })));
    const complete = { logs: [{ generationStatus: "complete" }] };
    await vi.waitFor(() => expect(queryClient.getQueryData(logsKey)).toMatchObject(complete));
    list.resolve(Response.json({ logs: [partialLog] }));
    await refresh;
    expect(queryClient.getQueryData(logsKey)).toMatchObject(complete);
  });

  it("keeps setup gated but lets a parent finish the first log after a month change", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(roster));
    await visitHeritage(false);
    await vi.waitFor(() => expect(container.textContent).toContain("Sam"));
    expect(container.textContent).not.toContain("Nurture & Admonition Log");
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(roster)).mockResolvedValueOnce(Response.json({ logs: [] }));
    await visitHeritage(false, true);
    await vi.waitFor(() => expect(container.textContent).toContain("New Log"));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Close log");

    const pending = { ...partialLog, entryText: longEntry, generationStatus: "pending", aiOutput: null };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(roster))
      .mockResolvedValueOnce(Response.json({ logs: [] }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "entry_created", entry: pending })))
      .mockImplementation(async url => String(url).includes("progression-state")
        ? Response.json({ hasAnnualPlan: true, hasMonthlyVision: false, hasLogs: true })
        : Response.json({ logs: [pending] }));
    await visitHeritage(false);
    await vi.waitFor(() => expect(container.textContent).toContain("Resume Sam’s log?"));
    expect(container.textContent).not.toMatch(/Monthly review|Prayer focus/);
    await click("Resume draft");
    expect(editor("entryText").value).toBe(longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(container.textContent).toContain(pendingMessage));
    expect(container.textContent).not.toContain("Resume draft");
    expect(container.textContent).not.toContain("New Log");
    expect(container.textContent).toContain("Monthly review");
    expect(container.textContent).toContain("Prayer focus");
    expect(fetch).toHaveBeenCalledWith("/api/kids-discipleship/progression-state?memberId=child-1");
    expect(queryClient.getQueryData(["kids-discipleship", "progression", "user-1", "child-1"]))
      .toMatchObject({ hasLogs: true, hasMonthlyVision: false });
  });

  it("keeps a saved reflection accessible on reload before the new month's vision", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pending = { ...partialLog, generationStatus: "pending" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(roster))
      .mockResolvedValueOnce(Response.json({ logs: [pending] }))
      .mockResolvedValueOnce(Response.json({ logs: [{ ...pending, generationStatus: "partial" }] }))
      .mockResolvedValueOnce(Response.json({ error: "Reflection already in progress." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ logs: [pending] }))
      .mockResolvedValueOnce(Response.json({ logs: [{
        ...pending, generationStatus: "complete", tags: ["recovered"], aiOutput: { call1: partialCall1, call2: {} },
      }] }));
    await visitHeritage(true);
    await vi.waitFor(() => expect(container.textContent).toContain(pendingMessage));
    expect(container.textContent).toContain(partialLog.entryText);
    expect(container.textContent).not.toContain("New Log");
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("Retry reflection"));
    await click("Retry reflection");
    await vi.waitFor(() => expect(container.textContent).toContain(pendingMessage));
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("recovered"));
    expect(container.textContent).not.toContain("New Log");
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => url))
      .toEqual(["/api/kids-discipleship/logs/log-1/reprocess"]);
  });

  it("offers the right child’s log after Escape and remount without publishing any fields", { timeout: 10_000 }, async () => {
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2", "user-1"], { logs: [] });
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
    // A replay renders immediately. Let its history refresh finish before replacing the fetch mock.
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));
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

  it.each(["done", "replay"])("keeps a %s completion over a pending refresh when the next GET fails", async mode => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const key = ["kids-discipleship", "logs", "child-1", "user-1"];
    const pending = { ...partialLog, id: "new", revision: "new", entryText: longEntry, generationStatus: "pending", aiOutput: null };
    const complete = {
      ...pending, tags: ["ready-now"], generationStatus: "complete", aiOutput: { call1: partialCall1, call2: {} },
    };
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream({ start(controller) { stream = controller; } }));
    const send = (event: object) => stream.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    vi.mocked(fetch).mockResolvedValueOnce(response).mockRejectedValueOnce(new Error("Offline"));
    await click("New Log");
    await write("entryText", longEntry);
    await click("Save Log");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    if (mode === "done") {
      await act(async () => send({ type: "entry_created", entry: pending }));
      await vi.waitFor(() => expect(container.textContent).toContain(longEntry));
    }
    await act(async () => {
      queryClient.setQueryData(key, { logs: [pending] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await act(async () => {
      send(mode === "done"
        ? { type: "done", entry: complete, ...complete.aiOutput }
        : { type: "entry_created", entry: complete, replayed: true });
      stream.close();
    });
    await vi.waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe("error"));
    expect(queryClient.getQueryData(key)).toMatchObject({ logs: [complete] });
    await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('button[title="Delete log"]')?.disabled).toBe(false));
    expect(container.textContent).toContain(partialCall1.summary);
    expect(container.textContent).not.toContain("We couldn’t check");
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    expect(fetch).toHaveBeenCalledTimes(2);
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

  it("polls the latest page and older pending IDs without downloading settled pages again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const key = ["kids-discipleship", "logs", "child-2", "user-1"];
    const focusKey = ["kids-discipleship", "prayer-focus", "child-2"];
    queryClient.setQueryData(focusKey, { stats: { pendingTagReviews: 1 } });
    const url = "/api/kids-discipleship/logs?memberId=child-2";
    const recent = { ...partialLog, id: "recent", generationStatus: "pending" };
    const older = { ...recent, id: "older" };
    const settled = { ...recent, id: "settled", generationStatus: "complete",
      aiOutput: { call1: partialCall1, call2: { tags: suggestions, tagReviewVersion: 0 } } };
    const page = (log: object, page = 1) => Response.json({ logs: [log], page, total: 3, limit: 1, totalPages: 3 });
    vi.mocked(fetch)
      .mockResolvedValueOnce(page(recent))
      .mockResolvedValueOnce(page(older, 2))
      .mockResolvedValueOnce(page(settled, 3))
      .mockResolvedValueOnce(page({ ...recent, generationStatus: "partial" }))
      .mockResolvedValueOnce(Response.json({ log: older }))
      .mockResolvedValueOnce(page({ ...recent, generationStatus: "partial" }))
      .mockResolvedValueOnce(Response.json({ log: { ...settled, id: "older" } }));
    await showChild("child-2");
    await vi.waitFor(() => expect(container.textContent).toContain("Review tags (1)"));
    await poll();
    await vi.waitFor(() => expect(queryClient.getQueryData(key)).toMatchObject({
      logs: [{ generationStatus: "partial" }, older, settled],
    }));
    expect(queryClient.getQueryState(focusKey)?.isInvalidated).toBe(false);
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("Review tags (2)"));
    expect(queryClient.getQueryState(focusKey)?.isInvalidated).toBe(true);
    await poll();
    const detail = "/api/kids-discipleship/logs/older";
    expect(vi.mocked(fetch).mock.calls.map(([path]) => path)).toEqual([
      url, url + "&page=2", url + "&page=3", url, detail, url, detail,
    ]);
  });

  it("refreshes older pages on explicit invalidation even while a reflection is pending", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const key = ["kids-discipleship", "logs", "child-2", "user-1"];
    const pending = { ...partialLog, generationStatus: "pending" };
    const older = { ...partialLog, id: "older", generationStatus: "complete", tags: ["Anger"],
      aiOutput: { call1: partialCall1, call2: { tags: suggestions, tagReviewVersion: 0 } } };
    const corrected = { ...older, tags: ["Honesty"], aiOutput: { call1: partialCall1,
      call2: { tags: { ...suggestions, heartIssue: [], virtue: ["Honesty"] }, tagReviewVersion: 1 } } };
    const meta = { page: 1, limit: 1, totalPages: 2, total: 2 };
    queryClient.setQueryData(key, { ...meta, logs: [pending, older] });
    await showChild("child-2");
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ ...meta, logs: [pending] }))
      .mockResolvedValueOnce(Response.json({ ...meta, page: 2, logs: [corrected] }));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: key }); });
    expect(queryClient.getQueryData(key)).toMatchObject({ logs: [pending, corrected] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("polls pending rows on reload and offers Retry only on a terminal failure", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const pending = { ...partialLog, generationStatus: "pending", aiOutput: null };
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2", "user-1"], { logs: [pending] });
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

  it("does not show a previous account’s pending log while checking the same child for another parent", async () => {
    const pending = { ...partialLog, generationStatus: "pending", aiOutput: null };
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2", "user-1"], { logs: [pending] });
    await showChild("child-2");
    expect(container.textContent).toContain(pending.entryText);
    const refreshed = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(refreshed.promise);
    await showChild("child-2", "user-2");
    expect(container.textContent).not.toContain(pending.entryText);
    expect(container.textContent).not.toContain(pendingMessage);
    await act(async () => {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      refreshed.resolve(Response.json({ logs: [] }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await vi.waitFor(() => expect(container.textContent).toContain("No logs yet"));
    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toEqual(await journalHeaders("user-2"));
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

  it("continues checking an already-complete conflict after an offline GET", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ error: "This log already has a complete shepherding reflection." }, { status: 409 }))
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(Response.json({ logs: [{
        ...partialLog, generationStatus: "complete", tags: ["already-complete"], aiOutput: { call1: partialCall1, call2: {} },
      }] }));
    await click("Retry reflection");
    await vi.waitFor(() => expect(container.textContent).toContain("We couldn’t check the reflection yet"));
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    await vi.waitFor(() => expect(container.textContent).toContain("already-complete"));
    expect(container.textContent).not.toContain("Retry reflection");
    await poll();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      "/api/kids-discipleship/logs/log-1/reprocess", logsURL, logsURL,
    ]);
    expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get("x-parrot-log-revision")).toBe(partialLog.id);
  });

  it.each([{ revision: "edited-and-reverted" }, { gospelConnection: "Changed" }])(
    "does not attach delayed retry stages or completion to a changed revision %o",
    async change => {
      const key = ["kids-discipleship", "logs", "child-1", "user-1"];
      const newer = { ...partialLog, ...change, aiOutput: null, generationStatus: "failed" };
      const retry = Promise.withResolvers<Response>();
      vi.mocked(fetch).mockReturnValueOnce(retry.promise).mockRejectedValueOnce(new Error("Offline"));
      await click("Retry reflection");
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      await act(async () => {
        queryClient.setQueryData(key, { logs: [newer] });
        retry.resolve(new Response([
          JSON.stringify({ type: "call1_complete", call1: partialCall1 }),
          JSON.stringify({ type: "call2_complete", call2: {} }),
          JSON.stringify({ type: "done", entry: partialLog, call1: partialCall1, call2: {} }),
        ].join("\n")));
      });
      await vi.waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe("error"));
      expect(queryClient.getQueryData(key)).toEqual({ logs: [newer] });
      expect(container.textContent).not.toContain("Shepherding Reflection");
    }
  );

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
    queryClient.setQueryData(["kids-discipleship", "logs", "child-2", "user-1"], {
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
    const logsKey = ["kids-discipleship", "logs", "child-1", "user-1"];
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
