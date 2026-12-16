// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChurchFinderPage from "./page";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/analytics/engagement-client", () => ({ getViewFlowId: () => "test", trackEngagement: vi.fn() }));
vi.mock("./components/church-discovery-panel", () => ({ ChurchDiscoveryPanel: () => null }));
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

it("surfaces offline failures on the first read and retry, then recovers on reconnect", async () => {
  onlineManager.setOnline(false);
  directory.mockRejectedValueOnce(new TypeError("Offline")).mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValueOnce(result(1));
  await render();
  await shows("We couldn’t load churches.");
  await click("Retry");
  await shows("We couldn’t load churches.");
  expect(directory).toHaveBeenCalledTimes(2);
  noPagers();
  await act(async () => onlineManager.setOnline(true));
  await shows("Chapel 1");
  expect(button("Retry")).toBeUndefined();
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
