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
  const header = document.body.appendChild(document.createElement("header"));
  header.className = "app-header";
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 360, 49));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  navigation = "navigate";
  y = 0;
  verseHeight = 120;
  vi.spyOn(performance, "getEntriesByType").mockImplementation(() => [{ type: navigation } as PerformanceNavigationTiming]);
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 170 - y, 320, verseHeight));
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

it.each([
  { position: "title", start: 80, height: 24, cached: false, final: 120, expected: 80 },
  { position: "title before failed verse", start: 80, height: 120, cached: false, final: 24, expected: 80 },
  { position: "start of the verse", start: 127, height: 120, cached: false, final: 120, expected: 127 },
  // At y=145 the whole 24px placeholder starting at 170 is behind the 49px header.
  { position: "partially visible verse", start: 144, height: 24, cached: true, final: 120, expected: 144 },
  { position: "verse entirely behind the header", start: 145, height: 24, cached: false, final: 120, expected: 241 },
])("returns to the $position on Back when the verse changes", async ({ start, height, cached, final, expected }) => {
  y = start;
  verseHeight = height;
  window.dispatchEvent(new Event("scroll"));
  leave(cached);
  if (cached) {
    document.body.hidden = false;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    await vi.waitFor(() => expect(y).toBe(start));
  } else {
    await act(async () => root.render(null));
    verseHeight = 24;
    navigation = "back_forward";
    await render();
  }
  expect(y).toBe(start);
  verseHeight = final;
  await act(async () => {
    document.querySelector("span")!.textContent = final === 24 ? "Error loading verse" : "The longer verse has arrived.";
  });
  expect(y).toBe(expected);
});

it.each(["restored", "cached", "scrolled", "shorter", "failed", "clamped"])(
  "keeps the verse visible when returning deep into a long passage (%s)", async scenario => {
    y = 378;
    verseHeight = 1464;
    window.dispatchEvent(new Event("scroll"));
    const cached = scenario === "cached";
    leave(cached);
    if (cached) {
      document.body.hidden = false;
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      await vi.waitFor(() => expect(y).toBe(378));
      return;
    }
    await act(async () => root.render(null));
    verseHeight = 24;
    navigation = "back_forward";
    // A short document may not have enough scroll range until the text arrives.
    if (scenario === "clamped") scroll.mockImplementationOnce(options => { y = Math.min(90, options.top!); });
    await render();
    // Keep the short placeholder at the reading edge. Otherwise browsers
    // anchor to the paragraph below, skipping the verse when it arrives.
    expect(y).toBe(scenario === "clamped" ? 90 : 170 - 49);
    if (scenario === "scrolled") y = 60;
    verseHeight = scenario === "failed" ? 24 : scenario === "shorter" ? 120 : 1464;
    await act(async () => {
      document.querySelector("span")!.textContent = scenario === "failed" ? "Error loading verse" : "The verse is here.";
    });
    if (scenario === "scrolled") expect(y).toBe(60);
    else if (scenario === "failed" || scenario === "shorter") expect(y).toBe(170 - 49);
    else expect(y).toBe(378);
  },
);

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
