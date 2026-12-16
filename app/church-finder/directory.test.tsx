// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChurchFinderPage from "./page";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/analytics/engagement-client", () => ({ getViewFlowId: () => "test", trackEngagement: vi.fn() }));
vi.mock("./components/church-discovery-panel", () => ({
  ChurchDiscoveryPanel: ({ onChurchCreated }: { onChurchCreated: () => void }) => (
    <button onClick={() => onChurchCreated()}>Recover saved church</button>
  ),
}));
vi.mock("./components/church-detail-dialog", () => ({ ChurchDetailDialog: () => null }));
vi.mock("./components/church-map", () => ({
  ChurchMap: ({ churches }: { churches: { name: string }[] }) => <p>Map of {churches[0]?.name}</p>,
}));

const directory = vi.fn<(url: string) => Promise<Response>>();
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

const result = (count: number, name = "Chapel") => Response.json({
  page: 1, pageSize: 50, total: count,
  items: Array.from({ length: count }, (_, i) => ({
    id: String(i), name: `${name} ${i + 1}`, website: `https://chapel${i}.example/`,
    city: "Meadow", state: null, latitude: null, longitude: null, confessionAdopted: false,
    denomination: { label: null, confidence: null, signals: [] }, status: "recommended",
    coverageRatio: null, badges: [], serviceTimes: [],
  })),
});
const outage = () => Response.json({ error: "internal detail" }, { status: 503 });
const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
const city = () => host.querySelector<HTMLInputElement>("#city-filter")!;
const filter = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(city(), value);
  city().dispatchEvent(new Event("input", { bubbles: true }));
});
const refresh = () => act(async () => {
  await client.invalidateQueries({ queryKey: ["churches"] });
});
const shows = (text: string) => vi.waitFor(async () => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.textContent).toContain(text);
});

function noPagers() {
  expect(host.querySelector('[aria-label="Go to next page"]')).toBeNull();
  expect(host.textContent).not.toContain("1–0 of 0");
}

function render(overall = 12) {
  client.setQueryData(["churches", "meta"], { states: [], denominations: [], totals: { overall } });
  return act(async () => root.render(
    <QueryClientProvider client={client}><ChurchFinderPage /></QueryClientProvider>
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", (url: string) => url === "/api/churches/meta"
    ? Promise.resolve(Response.json({ states: [], denominations: [], totals: { overall: 12 } }))
    : directory(url));
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  onlineManager.setOnline(true);
  client.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  directory.mockReset();
});

it("keeps loading and a failed lookup distinct from a successful empty directory in either view", async () => {
  const request = Promise.withResolvers<Response>();
  directory.mockReturnValueOnce(request.promise).mockResolvedValueOnce(result(0));
  await render(0);
  await shows("Loading churches");
  noPagers();
  await act(async () => request.resolve(outage()));
  await shows("We couldn’t load churches.");
  expect(host.textContent).not.toMatch(/No churches|internal detail|directory yet/);
  noPagers();
  await click("Map View");
  expect(button("Retry")).toBeDefined();
  expect(host.textContent).not.toContain("Map of");
  await click("Retry");
  await shows("There are no churches in the directory yet.");
  expect(directory.mock.calls[0]).toEqual(directory.mock.calls[1]);
  expect(button("Retry")).toBeUndefined();
  await click("List View");
  noPagers();
});

it.each(["initial", "refresh"])("keeps Retry focused through a second %s failure and focuses results on success", async kind => {
  const pending = Promise.withResolvers<Response>();
  const message = kind === "initial" ? "We couldn’t load churches." : "We couldn’t refresh these results.";
  if (kind === "refresh") directory.mockResolvedValueOnce(result(1));
  directory.mockResolvedValueOnce(outage()).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(result(1, "Updated"));
  await render();
  if (kind === "refresh") {
    await shows("Chapel 1");
    await refresh();
  }
  await shows(message);
  const retry = button("Retry")!;
  retry.focus();
  await act(async () => { retry.click(); retry.click(); });
  await shows(kind === "initial" ? "Loading churches…" : "Refreshing churches…");
  expect(button("Retry")).toBe(retry);
  expect(document.activeElement).toBe(retry);
  expect(retry.disabled).toBe(false);
  expect(retry.getAttribute("aria-disabled")).toBe("true");
  expect(retry.getAttribute("aria-busy")).toBe("true");
  await click("Retry");
  expect(directory).toHaveBeenCalledTimes(kind === "initial" ? 2 : 3);
  await act(async () => pending.resolve(outage()));
  await shows(message);
  expect(document.activeElement).toBe(retry);
  expect(retry.getAttribute("aria-disabled")).toBe("false");
  expect(retry.getAttribute("aria-busy")).toBe("false");
  await click("Retry");
  await shows("Updated 1");
  expect(button("Retry")).toBeUndefined();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Church directory results");
});

it("does not transfer retry state or focus to a new filter", async () => {
  const previous = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  directory.mockResolvedValueOnce(outage()).mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
  await render();
  await shows("We couldn’t load churches.");
  button("Retry")!.focus();
  await click("Retry");
  await shows("Loading churches…");
  city().focus();
  await filter("Meadow");
  expect(button("Retry")).toBeUndefined();
  await act(async () => previous.resolve(result(1)));
  await shows("Loading churches…");
  expect(document.activeElement).toBe(city());
  await act(async () => current.resolve(result(1, "Current")));
  await shows("Current 1");
  expect(document.activeElement).toBe(city());
});

it("labels a stale page and retries only the same filter without changing the requested page", async () => {
  const retry = Promise.withResolvers<Response>();
  directory.mockResolvedValueOnce(result(12)).mockResolvedValueOnce(result(12))
    .mockResolvedValueOnce(outage()).mockReturnValueOnce(retry.promise);
  await render();
  await shows("Chapel 1");
  await filter("Meadow");
  await shows("Chapel 1");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Go to next page"]')!.click());
  expect(host.textContent).toContain("Chapel 11");
  await refresh();
  await shows("We couldn’t refresh these results. Showing the previous list.");
  expect(host.textContent).toContain("Chapel 11");
  await click("Retry");
  expect(host.textContent).toContain("Chapel 11");
  await act(async () => retry.resolve(result(12, "Updated")));
  await shows("Updated 11");
  expect(host.textContent).toContain("11–12 of 12");
  expect(button("Retry")).toBeUndefined();
  expect(city().value).toBe("Meadow");
  expect(directory.mock.calls.slice(1)).toEqual(Array(3).fill([expect.stringContaining("city=Meadow")]));
});

it("offers reset on successful zero matches and does not present a failed refresh as a fresh zero", async () => {
  directory.mockResolvedValueOnce(result(12)).mockResolvedValueOnce(result(0))
    .mockResolvedValueOnce(outage()).mockResolvedValueOnce(result(0));
  await render();
  await shows("Chapel 1");
  await filter("Harbor");
  await shows("No churches match your filters.");
  noPagers();
  await refresh();
  await shows("We couldn’t refresh these results.");
  expect(host.textContent).not.toMatch(/No churches|Showing the previous list/);
  noPagers();
  await click("Retry");
  await shows("No churches match your filters.");
  expect(city().value).toBe("Harbor");
  await click("Reset filters");
  await shows("Chapel 1");
  expect(city().value).toBe("");
});

it.each(["reset", "refresh"])("keeps focus in the directory when %s removes the inline Reset filters action", async action => {
  directory.mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(0)).mockResolvedValueOnce(result(1));
  await render();
  await shows("Chapel 1");
  await filter("Harbor");
  await shows("No churches match your filters.");
  const results = host.querySelector<HTMLElement>('section[aria-label="Church directory results"]')!;
  const reset = results.querySelector("button")!;
  expect(reset.textContent).toBe("Reset filters");
  reset.focus();
  expect(document.activeElement).toBe(reset);
  if (action === "reset") await act(async () => reset.click());
  else await refresh();
  await shows("Chapel 1");
  expect(reset.isConnected).toBe(false);
  expect(document.activeElement).toBe(results);
  expect(city().value).toBe(action === "reset" ? "" : "Harbor");
});

it("ignores a late failure for a different filter", async () => {
  const previous = Promise.withResolvers<Response>();
  directory.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(result(2));
  await render();
  await filter("Meadow");
  await shows("Chapel 2");
  await act(async () => previous.resolve(outage()));
  await shows("Chapel 2");
  expect(button("Retry")).toBeUndefined();
});

it.each(["initial", "refresh"])("supersedes an inactive %s read when a saved church is recovered under other filters", async kind => {
  const previous = Promise.withResolvers<Response>();
  if (kind === "refresh") directory.mockResolvedValueOnce(result(1));
  directory.mockReturnValueOnce(previous.promise).mockResolvedValueOnce(result(0))
    .mockResolvedValueOnce(result(0)).mockResolvedValueOnce(result(1, "Recovered"));
  await render();
  if (kind === "refresh") {
    await shows("Chapel 1");
    await act(async () => { void client.invalidateQueries({ queryKey: ["churches"] }); });
    await shows("Refreshing churches…");
  }
  await filter("Harbor");
  await shows("No churches match your filters.");
  await click("Recover saved church");
  await shows("No churches match your filters.");
  await act(async () => previous.resolve(result(0)));
  await click("Reset filters");
  await shows("Recovered 1");
  expect(directory.mock.calls.at(-1)).toEqual(directory.mock.calls[0]);
});

it("surfaces offline failures on the first read and retry, then recovers on reconnect", async () => {
  onlineManager.setOnline(false);
  directory.mockRejectedValueOnce(new TypeError("Offline")).mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValueOnce(result(1));
  await render();
  await shows("We couldn’t load churches.");
  const retry = button("Retry")!;
  retry.focus();
  await click("Retry");
  await shows("We couldn’t load churches.");
  expect(directory).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(retry);
  noPagers();
  city().focus();
  await act(async () => onlineManager.setOnline(true));
  await shows("Chapel 1");
  expect(button("Retry")).toBeUndefined();
  expect(document.activeElement).toBe(city());
});

it("distinguishes a zero under the default status filter from a directory with no entries", async () => {
  directory.mockResolvedValueOnce(result(0));
  await render(10);
  await shows("No churches match your filters. Try a different church status.");
  noPagers();
});

it("keeps a partial directory out of the cache and retries all server pages", async () => {
  const page = async (number: number, total: number) => {
    const { items } = await result(total).json();
    return Response.json({ page: number, pageSize: 50, total, items: items.slice((number - 1) * 50, number * 50) });
  };
  directory.mockReturnValueOnce(page(1, 51)).mockReturnValueOnce(page(2, 50))
    .mockReturnValueOnce(page(1, 51)).mockReturnValueOnce(page(2, 51));
  await render();
  await shows("We couldn’t load churches.");
  noPagers();
  await click("Retry");
  await shows("1–10 of 51");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Go to last page"]')!.click());
  await shows("Chapel 51");
  expect(directory.mock.calls[0]).toEqual(directory.mock.calls[2]);
  expect(directory.mock.calls[1]).toEqual(directory.mock.calls[3]);
});

it.each([
  { page: 1, pageSize: 0, total: 1, items: [] },
  { page: 1, pageSize: 50, total: 0 },
  { page: 1, pageSize: 50, total: 11, items: [] },
  { page: 1, pageSize: 50, total: 1, items: [null] },
])("rejects an incomplete directory page instead of showing no results", async payload => {
  directory.mockResolvedValueOnce(Response.json(payload));
  await render();
  await shows("We couldn’t load churches.");
  noPagers();
});
