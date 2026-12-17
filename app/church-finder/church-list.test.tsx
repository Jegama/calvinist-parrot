// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChurchListItem } from "@/types/church";
import { ChurchList } from "./components/church-list";

vi.mock("./components/church-observation", () => ({ ChurchObservation: () => null }));

const chapel: ChurchListItem = {
  id: "north / chapel?x=1&y=#", name: "North Chapel", website: "https://north.example/visit",
  city: "Harbor", state: "North", latitude: null, longitude: null, confessionAdopted: true,
  status: "not_endorsed", coverageRatio: 0.6, badges: [], serviceTimes: [{ id: "1", label: "Sunday at 10 AM" }],
  denomination: { label: "Presbyterian", confidence: 0.92, signals: [] },
};
const badges = ["📜 Reformed", "📖 Expository Preaching", "🔥 Charismatic", "⚠️ Non-Trinitarian"];
const select = vi.fn();
let root: Root;
let host: HTMLDivElement;
const render = (items: ChurchListItem[], page = 1) => act(async () => root.render(
  <ChurchList
    items={items} onSelect={select} showingResults page={page} total={55}
    pageSize={10} onPageChange={vi.fn()}
  />
));

// Observe the browser's default action after React handlers run, then prevent
// jsdom from attempting to navigate.
function click(target: Element, options: MouseEventInit = {}) {
  let handled = false;
  const record = (event: MouseEvent) => {
    handled = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener("click", record);
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...options }));
  document.removeEventListener("click", record);
  return handled;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  window.getSelection()?.removeAllRanges();
  host.remove();
  select.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("links every listing by title and preserves native gestures for the shareable URL", async () => {
  await render([chapel, { ...chapel, id: "2", name: "South Chapel", badges }]);
  const links = host.querySelectorAll<HTMLAnchorElement>("h3 a");
  expect([...links].map(link => link.textContent)).toEqual(["North Chapel", "South Chapel"]);
  const title = links[0];
  expect(title.getAttribute("href")).toBe("/church-finder?church=north%20%2F%20chapel%3Fx%3D1%26y%3D%23");
  title.focus();
  expect(document.activeElement).toBe(title);
  for (const gesture of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    expect(click(title, gesture)).toBe(false);
  }
  expect(select).not.toHaveBeenCalled();
  expect(click(title, { detail: 0 })).toBe(true);
  expect(select).toHaveBeenCalledExactlyOnceWith(chapel, title);
  expect(click(links[1], { detail: 1 })).toBe(true);
  expect(select).toHaveBeenCalledTimes(2);
});

it("keeps website, badge action and text selection independent of a card click", async () => {
  const listing = { ...chapel, badges };
  await render([listing]);
  const title = host.querySelector("h3 a")!;
  const website = host.querySelector('a[href="https://north.example/visit"]')!;
  const service = [...host.querySelectorAll("span")].find(span => span.textContent === "Sunday at 10 AM")!;
  const more = host.querySelector('button[aria-label="View 1 more badge"]')!;
  expect(website.textContent).toContain("north.example");
  expect(click(website)).toBe(false);
  click(host.querySelector("[data-church-badge]")!);
  const range = document.createRange();
  range.selectNodeContents(service);
  window.getSelection()!.addRange(range);
  click(service);
  window.getSelection()!.removeAllRanges();
  expect(select).not.toHaveBeenCalled();
  click(service);
  expect(select).toHaveBeenCalledExactlyOnceWith(listing, title);
  click(more);
  expect(select).toHaveBeenCalledTimes(2);
  expect(select).toHaveBeenLastCalledWith(listing, more);
});

it("distinguishes an adopted confession from a general Reformed recommendation", async () => {
  const recommended = { ...chapel, status: "recommended" as const, badges: ["📜 Reformed"] };
  await render([recommended]);
  expect(host.querySelector("[data-church-badge]")?.textContent).toBe("Historic Reformed (Confessional)");
  expect(host.querySelectorAll(".status--confessional")).toHaveLength(1);
  expect(host.textContent).not.toContain("Recommended");

  await render([{ ...recommended, confessionAdopted: false }]);
  expect(host.querySelector("[data-church-badge]")?.textContent).toBe("Recommended");
  expect(host.querySelector(".status--confessional")).toBeNull();
});

it("keeps the evaluation visible alongside a confession and names the percentage it shows", async () => {
  await render([chapel]);
  expect(host.textContent).toContain("Not Endorsed");
  expect(host.textContent).toContain("Historic Reformed (Confessional)");
  expect(host.textContent).toContain("Denomination confidence");
  expect(host.textContent).toContain("92%");
  expect(host.textContent).not.toContain("60%");
  expect(host.textContent).not.toContain("Limited Information");
  expect(host.textContent).toContain("Harbor, North");
  await render([{ ...chapel, website: "bad website", denomination: { ...chapel.denomination, label: null } }]);
  expect(host.textContent).not.toContain("92%");
  expect(host.querySelector("a[target]")).toBeNull();
});

it("scrolls only on a page change and honors reduced motion", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await render([chapel]);
  expect(window.scrollTo).not.toHaveBeenCalled();
  await render([chapel], 6);
  expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" }));
});
