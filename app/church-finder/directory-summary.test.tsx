// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChurchFilters } from "./api";
import { ChurchFiltersBar } from "./components/church-filters";
import { DEFAULT_STATUS, DirectorySummary } from "./components/directory-summary";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Directory({ initial, count, showPanels }: { initial: ChurchFilters; count?: number; showPanels?: boolean }) {
  const [filters, setFilters] = useState(initial);
  const [viewMode, onViewModeChange] = useState<"list" | "map">("list");
  const props = { filters, onFiltersChange: setFilters, onReset: () => setFilters({ status: DEFAULT_STATUS }) };
  const panel = { ...props, viewMode, onViewModeChange, denominations: ["Presbyterian"], availableStates: ["Mason"] };
  return (
    <>
      <DirectorySummary {...props} count={count} />
      {showPanels && <ChurchFiltersBar {...panel} />}
      {showPanels && <ChurchFiltersBar {...panel} />}
      <output>{JSON.stringify(filters)}</output>
    </>
  );
}

const summary = () => host.querySelector<HTMLElement>('section[aria-label="Directory filters"]')!;
const filters = () => JSON.parse(host.querySelector("output")!.textContent!);
const remove = (name: string) => summary().querySelector<HTMLButtonElement>(`[aria-label="Remove ${name}"]`)!;
const reset = () => [...summary().querySelectorAll("button")].find(button => button.textContent === "Reset filters");
const activate = (button: HTMLButtonElement) => act(async () => {
  button.focus();
  button.click();
});

it("explains the default exclusions and never reports an unavailable total as zero", async () => {
  await act(async () => root.render(<Directory initial={{}} />));
  expect(summary().textContent).not.toContain("0 churches");
  expect(summary().textContent).toContain("hides Limited Information and Not Endorsed");
  expect(summary().textContent).toContain("includes unevaluated churches");
  expect(summary().querySelector("button")).toBeNull();
  await act(async () => root.render(<Directory initial={{}} count={55} />));
  expect(summary().textContent).toContain("55 churches");
  await act(async () => root.render(<Directory initial={{}} count={1} />));
  expect(summary().textContent).toContain("1 church");
  expect(summary().textContent).not.toContain("1 churches");
});

it("removes individual filters without opening the panel and restores default exclusions on status removal", async () => {
  const initial: ChurchFilters = { page: 3, city: "Pine Haven", state: "Mason", denomination: "Presbyterian", status: "recommended" };
  await act(async () => root.render(<Directory initial={initial} count={19} />));
  expect(summary().textContent).toContain("19 churches");
  expect(summary().textContent).toContain("Reset clears your filters");
  await activate(remove("state filter, Mason"));
  expect(filters()).toEqual({ ...initial, page: 1, state: null });
  expect(document.activeElement).toBe(remove("denomination filter, Presbyterian"));
  await activate(remove("status filter, Recommended"));
  expect(filters().status).toBe(DEFAULT_STATUS);
  expect(document.activeElement).toBe(remove("denomination filter, Presbyterian"));
  await activate(remove("denomination filter, Presbyterian"));
  expect(document.activeElement).toBe(remove("city filter, Pine Haven"));
  await activate(remove("city filter, Pine Haven"));
  expect(document.activeElement).toBe(summary());
  expect(filters()).toEqual({ page: 1, city: null, state: null, denomination: null, status: DEFAULT_STATUS });
  expect(reset()).toBeUndefined();
});

it("keeps focus on the summary when resetting or deferring to the zero-result recovery action", async () => {
  const initial: ChurchFilters = { city: "Pine Haven", status: "limited_information" };
  await act(async () => root.render(<Directory initial={initial} />));
  reset()!.focus();
  await act(async () => root.render(<Directory initial={initial} count={0} />));
  expect(summary().textContent).toContain("0 churches");
  expect(reset()).toBeUndefined();
  expect(document.activeElement).toBe(summary());
  expect(remove("status filter, Limited Information")).toBeTruthy();
  await act(async () => root.render(<Directory initial={initial} count={19} />));
  await activate(reset()!);
  expect(filters()).toEqual({ status: DEFAULT_STATUS });
  expect(document.activeElement).toBe(summary());
  expect(summary().querySelector("button")).toBeNull();
});

it("keeps the mobile and desktop filters independently labelled and reflects changes in both", async () => {
  await act(async () => root.render(<Directory initial={{}} count={55} showPanels />));
  const labels = [...host.querySelectorAll("label")];
  expect(labels.map(label => label.textContent)).toEqual(["State", "Denomination", "Church Status", "State", "Denomination", "Church Status"]);
  expect(new Set(labels.map(label => label.htmlFor)).size).toBe(6);
  for (const label of labels) expect(label.control).toBe(label.parentElement!.querySelector('[role="combobox"]'));
  for (const [index, key] of [[0, "m"], [4, "p"], [2, "r"]] as const) {
    await act(async () => { labels[index].control!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  }
  expect(filters()).toEqual({ page: 1, state: "Mason", denomination: "Presbyterian", status: "recommended" });
  expect(labels[5].control?.textContent).toBe("Recommended");
  expect(remove("state filter, Mason")).toBeTruthy();
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('[aria-pressed]')];
  await activate(buttons[1]);
  expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "true"]);
});
