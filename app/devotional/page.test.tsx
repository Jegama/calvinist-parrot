// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DevotionalPage from "./page";

vi.mock("./reading-time", () => ({ observeDevotionalReading: vi.fn() }));
vi.mock("@/components/BibleVerseText", () => ({ BibleVerseText: () => <span>Verse text</span> }));

const reading = {
  readingId: "today", title: "The garden", bible_verse: "John 3:16",
  devotional: "Morning in the garden. [Read more](/about)",
};
const entry = { engagementView: { id: "same-view" }, __NA: true };
let root: ReturnType<typeof createRoot>;
let y: number;
let verseHeight: number;
let navigation: string;
const scroll = vi.fn((options: ScrollToOptions) => { y = options.top!; });
const render = () => act(async () => root.render(<DevotionalPage />));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(reading)));
  window.history.replaceState(entry, "", "/devotional");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  navigation = "navigate";
  y = 0;
  verseHeight = 120;
  vi.spyOn(performance, "getEntriesByType").mockImplementation(() => [{ type: navigation } as PerformanceNavigationTiming]);
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => verseHeight);
  vi.stubGlobal("scrollTo", scroll);
  // On a cached departure Chromium can run the account mask first.
  window.addEventListener("pagehide", event => {
    if (!event.persisted) return;
    document.body.hidden = true;
    y = 0;
  }, { capture: true, once: true });
  await render();
  y = 1700;
  window.dispatchEvent(new Event("scroll"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.hidden = false;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function leave(persisted: boolean) {
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted }));
  y = 0;
  expect(history.state).toMatchObject(entry);
}

it("leaves native scroll anchoring enabled when a verse arrives during a fresh reading", async () => {
  const verse = document.querySelector("span")!;
  expect(verse.closest('[class*="overflow-anchor:none"], [style*="overflow-anchor: none"]')).toBeNull();
  verseHeight += 96;
  await act(async () => { verse.textContent = "The rest of the verse has arrived."; });
  expect(scroll).not.toHaveBeenCalled();
});

it("restores a cached reading after the account mask lifts without interfering with canceled clicks", async () => {
  const link = document.querySelector("a")!;
  link.addEventListener("click", event => event.preventDefault());
  link.click();
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  expect(history.state).toEqual(entry);
  leave(true);
  window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  document.body.hidden = false;
  await vi.waitFor(() => expect(y).toBe(1700));
  expect(history.state).toEqual(entry);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(["same", "scrolled", "changed", "reload", "moved during verse", "failed verse", "slow first verse", "native adjustment"])(
  "handles a delayed devotional and verse on return (%s)", async scenario => {
    if (scenario === "slow first verse") verseHeight = 24;
    leave(false);
    await act(async () => root.render(null));
    navigation = scenario === "reload" ? "reload" : "back_forward";
    const pending = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    await render();
    expect(scroll).not.toHaveBeenCalled();
    if (scenario === "scrolled") y = 50;
    verseHeight = 24;
    await act(async () => pending.resolve(Response.json({
      ...reading, readingId: scenario === "changed" ? "tomorrow" : reading.readingId,
    })));
    expect(history.state).toEqual(entry);
    if (["scrolled", "changed", "reload"].includes(scenario)) {
      expect(scroll).not.toHaveBeenCalled();
      return;
    }
    expect(y).toBe(scenario === "slow first verse" ? 1700 : 1604);
    if (scenario === "moved during verse") y = 1400;
    if (scenario === "native adjustment") y += 96;
    const failed = scenario === "failed verse";
    verseHeight = failed ? 24 : 120;
    await act(async () => {
      document.querySelector("span")!.textContent = failed ? "Error loading verse" : "The longer verse has arrived.";
    });
    if (scenario === "moved during verse") expect(y).toBe(1400);
    else if (scenario === "slow first verse") expect(y).toBe(1796);
    else expect(y).toBe(failed ? 1604 : 1700);
    if (scenario === "native adjustment") expect(scroll).toHaveBeenCalledOnce();
  },
);
