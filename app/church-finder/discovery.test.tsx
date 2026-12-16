// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { trackEngagement } from "@/lib/analytics/engagement-client";
import ChurchFinderPage from "./page";

const auth = vi.hoisted(() => ({
  identityUnavailable: false, refresh: vi.fn(async () => true), user: { $id: "robin" } as { $id: string } | null, loading: false, draftGeneration: "one",
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/lib/analytics/engagement-client", () => ({ trackEngagement: vi.fn(), getViewFlowId: () => "church" }));
vi.mock("./components/church-map", () => ({ ChurchMap: () => null }));
vi.mock("./components/church-filters", () => ({ ChurchFiltersBar: () => null }));
vi.mock("./components/church-detail-dialog", () => ({
  ChurchDetailDialog: ({ church }: { church?: { name: string } }) => church && <h2>{church.name}</h2>,
}));

const site = "https://www.grace.example/";
const listing = { id: "listed", name: "Grace Chapel", website: site, evaluation: { id: "first" } };
const next = "https://meadow.example/";
const found = { exists: true, churchId: listing.id };
const candidate = { ...listing, id: "city-1", address: { city: "Harbor", state: "North" } };
const check = vi.fn(async () => Response.json({ exists: false }));
const submit = vi.fn(async () => Response.json(listing));
const progress = vi.fn<typeof fetch>();
const search = vi.fn(async () => Response.json([candidate]));
const directory = vi.fn(async () => Response.json({ items: [], total: 0, page: 1, pageSize: 50 }));
const metadata = vi.fn(async () => Response.json({ states: [], denominations: [] }));
const field = (name = "Church website") => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
const cityResults = () => field("City name").closest("section")!;
const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
const click = (label: string) => act(async () => button(label)!.click());
const type = (value: string, name?: string) => act(async () => {
  const input = field(name);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
let visit = 0;
function render() {
  return act(async () => root.render(
    <QueryClientProvider client={client}><ChurchFinderPage key={visit} /></QueryClientProvider>
  ));
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/church-finder");
  Object.assign(auth, { identityUnavailable: false, user: { $id: "robin" }, loading: false, draftGeneration: "one" });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/churches/search?")) return search();
    if (path.startsWith("/api/churches/check?")) return check();
    if (path === "/api/web/churches" && init?.method === "POST") return submit();
    if (path.startsWith("/api/web/churches/status?")) return progress(path, init);
    if (path === "/api/churches/meta") return metadata();
    if (path === "/api/churches/listed") return Response.json(listing);
    if (path === "/api/churches/gone") return new Response(null, { status: 404 });
    if (path.startsWith("/api/churches?")) return directory();
    throw new Error("Unexpected request " + path);
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render();
  await click("Add a church");
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const operation = {
  operationId: "c1d36b57-956f-4da5-9a39-13d5b6b2ce26",
  startedAt: "2026-12-13T10:00:00.000Z",
};
const receipt = "46dd6280-c774-4f0a-b096-1d454bd6eb29";
const acceptance = () => Response.json({ ...operation, status: "pending", stage: null, receipt }, { status: 202 });
const stage = (stage: string | null) => Response.json({ ...operation, status: "pending", stage });
const advance = (seconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
const status = () => host.querySelector('[role="status"]')!;
const timer = () => host.querySelector('[role="timer"]');

it.each([true, false])("focuses the add heading and returns to the trigger on Escape or Close (reduced motion %s)", async reduced => {
  visit++;
  await render();
  const trigger = button("Add a church")!;
  const directoryCity = host.querySelector("#city-filter")!;
  const nextControl = (from: Element) => [...host.querySelectorAll("button:not(:disabled), input, a[href]")].find(element =>
    from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(nextControl(directoryCity)).toBe(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  const website = field();
  const scroll = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduced && query === "(prefers-reduced-motion: reduce)" }));
  try {
    trigger.focus();
    await click("Add a church");
    const heading = host.querySelector("h2")!;
    expect(heading.textContent).toBe("Add a church");
    expect(document.activeElement).toBe(heading);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(scroll.mock.contexts[0]).toBe(heading);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: reduced ? "instant" : "smooth" }));
    expect(nextControl(heading)).toBe(website);
    await type(next);
    const city = field("City name");
    city.focus();
    await act(async () => {
      city.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(heading.isConnected).toBe(false);
    await click("Add a church");
    expect(field()).toBe(website);
    expect(field().value).toBe(next);
    button("Close")!.focus();
    await click("Close");
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    visit++;
    await render();
    await click("Add a church");
    const resumedHeading = host.querySelector("h2")!;
    expect(document.activeElement).toBe(resumedHeading);
    expect(nextControl(resumedHeading)).toBe(button("Resume draft"));
    expect(field()).toBeNull();
    await click("Resume draft");
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe(next);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});

it("observes delayed city matches only when the closed add form is reopened", async () => {
  const delayed = Promise.withResolvers<Response>();
  search.mockReturnValueOnce(delayed.promise);
  check.mockResolvedValueOnce(Response.json(found));
  await type("Harbor", "City name");
  await click("Search");
  await click("Close");
  await act(async () => delayed.resolve(Response.json([candidate])));
  await vi.waitFor(() => expect(button("View")).toBeDefined());
  expect(trackEngagement).not.toHaveBeenCalled();
  await click("Add a church");
  expect(trackEngagement).toHaveBeenCalledExactlyOnceWith("church", "results_viewed", "church");
  expect(search).toHaveBeenCalledOnce();
});

it("offers either route to a website check without leaving the form between fields", () => {
  const form = field().closest("[data-state]")!;
  const sections = [...form.querySelectorAll("section")];
  expect(sections.map(section => section.querySelector("h3")?.textContent)).toEqual([
    "I have the website", "Find by city",
  ]);
  expect(sections[0].querySelector("input")).toBe(field());
  expect(sections[1].querySelector("input")).toBe(field("City name"));
  expect(form.querySelector("input, button, a")).toBe(field());
  expect(sections[1].querySelector("input, button, a")).toBe(field("City name"));
});

it("keeps full addresses and website suffixes with the right same-name city actions through selection and reload", async () => {
  const matches = ["north", "south"].map(side => ({
    ...candidate, id: side,
    displayName: `Grace Chapel, 1750 Long Meadow Road, Harbor, North, ${side} entrance`,
    website: `https://grace-chapel-in-the-harbor-and-meadow-district.${side}.example/`,
  }));
  search.mockResolvedValueOnce(Response.json([...matches, { ...candidate, id: "other", displayName: "  " }]));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const rows = () => [...cityResults().querySelectorAll("li")];
  function checkRows() {
    for (const [i, match] of matches.entries()) {
      const row = rows()[i];
      const action = row.querySelector("button")!;
      const description = document.getElementById(action.getAttribute("aria-describedby")!)!;
      expect(row.contains(description)).toBe(true);
      expect(description.textContent).toContain(match.displayName);
      expect(description.querySelector("a")?.textContent).toBe(match.website);
      expect(description.querySelector("a")?.href).toBe(match.website);
      expect(row.querySelector(".truncate")).toBeNull();
    }
    expect(rows()[2].textContent).toContain("Harbor, North");
  }
  checkRows();
  const pending = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(pending.promise);
  const action = rows()[1].querySelector("button")!;
  await act(async () => action.click());
  expect(document.activeElement).toBe(action);
  expect(action.textContent).toBe("View progress");
  expect(rows()[1].getAttribute("aria-current")).toBe("true");
  expect(rows()[0].hasAttribute("aria-current")).toBe(false);
  const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(String(post?.[1]?.body)).website).toBe(matches[1].website);
  await act(async () => pending.resolve(Response.json({ ...listing, website: matches[1].website })));
  visit++;
  await render();
  await click("Resume draft");
  checkRows();
  expect(rows()[1].getAttribute("aria-current")).toBe("true");
  expect(search).toHaveBeenCalledOnce();
  expect(submit).toHaveBeenCalledOnce();
});

it("distinguishes a failed city search from zero matches and retries the unchanged query", async () => {
  search.mockRejectedValueOnce(new Error("Private diagnostic")).mockResolvedValueOnce(Response.json([]));
  await type("Harbor", "City name");
  await type("North", "State name");
  await type(next);
  await click("Search");
  await vi.waitFor(() => expect(button("Retry")).toBeDefined());
  expect(host.textContent).toContain("We couldn’t search for churches in Harbor.");
  expect(host.textContent).not.toContain("Private diagnostic");
  expect(host.textContent).not.toContain("No churches found in Harbor.");
  await click("Retry");
  await vi.waitFor(() => expect(button("Try another city")).toBeDefined());
  expect(status().textContent).toContain("No churches found in Harbor.");
  expect(button("Search")?.getAttribute("aria-describedby")).toBe("church-city-empty");
  expect(button("Retry")).toBeUndefined();
  const calls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("/api/churches/search?"));
  expect(calls.map(([url]) => url)).toEqual(Array(2).fill("/api/churches/search?city=Harbor&state=North"));
  await click("Try another city");
  expect(document.activeElement).toBe(field("City name"));
  expect(field("State name").value).toBe("North");
  expect(field().value).toBe(next);
  await type("Valley", "City name");
  expect(button("Try another city")).toBeUndefined();
});

it("reports offline city requests and retries in place instead of waiting for reconnection", async () => {
  search.mockRejectedValue(new Error("Offline"));
  onlineManager.setOnline(false);
  try {
    await type("Harbor", "City name");
    await click("Search");
    await vi.waitFor(() => expect(button("Retry")).toBeDefined());
    await click("Retry");
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(button("Retry")).toBeDefined());
    expect(field("City name").value).toBe("Harbor");
    expect(host.textContent).toContain("We couldn’t search for churches in Harbor.");
  } finally {
    onlineManager.setOnline(true);
  }
});

it("keeps missing and invalid websites as candidates and validates manual input without losing the search", async () => {
  const unusable = [null, "unknown", "bad host.example", "bad%20host.example", "ftp://grace.example"];
  search.mockResolvedValueOnce(Response.json(unusable.map((website, i) => ({
    ...candidate, id: String(i), name: "Chapel " + i, website,
  }))));
  await type("Harbor", "City name");
  await type("North", "State name");
  await click("Search");
  await vi.waitFor(() => expect(button("Add website")).toBeDefined());
  expect(host.textContent).toContain("Found 5 results");
  expect(host.textContent).toContain("No website listed. Add the website if you know it.");
  expect(cityResults().querySelectorAll("li a")).toHaveLength(0);
  await type("unknown");
  await click("Add website");
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("unknown");
  for (const value of ["unknown", "https://", "bad host.example", "bad%20host.example"]) {
    await type(value);
    await click("Evaluate & add");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toBe("church-website-error");
    expect(host.textContent).toContain("Enter a valid website, such as grace.example.");
    expect(field().value).toBe(value);
  }
  expect(check).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  check.mockResolvedValueOnce(Response.json(found));
  await type("église.example:8443/our beliefs");
  await click("Evaluate & add");
  expect(button("View existing church")).toBeDefined();
  expect(field().getAttribute("aria-invalid")).toBe("false");
  expect(field("City name").value).toBe("Harbor");
  expect(field("State name").value).toBe("North");
  expect(host.textContent).toContain("Selected church");
  expect(host.textContent).toContain("Found 5 results");
  expect(search).toHaveBeenCalledOnce();
});

it("labels a stale city refresh across reload and clears only that error on successful retry", async () => {
  search.mockResolvedValueOnce(Response.json([candidate])).mockResolvedValueOnce(new Response(null, { status: 502 }));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  await click("Search");
  await vi.waitFor(() => expect(button("Retry")).toBeDefined());
  visit++;
  await render();
  await click("Resume draft");
  expect(host.textContent).toContain("Showing the previous list.");
  expect(button("Evaluate")).toBeDefined();
  await type("invalid");
  await click("Evaluate & add");
  await click("Retry");
  await vi.waitFor(() => expect(button("Search")).toBeDefined());
  expect(host.textContent).not.toContain("Showing the previous list.");
  expect(field().getAttribute("aria-invalid")).toBe("true");
  expect(field().value).toBe("invalid");
});

it("keeps candidate nine’s retry next to its own action across another selection, a reload and an uncertain reply", async () => {
  const candidates = Array.from({ length: 10 }, (_, i) => ({
    ...candidate, id: String(i), name: `Chapel ${i + 1}`, website: `https://site${i + 1}.example/`,
  }));
  candidates[0].website = candidates[8].website + "other";
  search.mockResolvedValueOnce(Response.json(candidates));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const row = (n: number) => [...cityResults().querySelectorAll("li")].find(el => el.textContent?.startsWith("Chapel " + n))!;
  const action = (n: number) => row(n).querySelector("button")!;
  const press = (button: HTMLButtonElement) => act(async () => { button.focus(); button.click(); });
  const blocked = Promise.withResolvers<Response>();
  const scrollNinth = vi.fn();
  const scrollTenth = vi.fn();
  row(9).scrollIntoView = scrollNinth;
  row(10).scrollIntoView = scrollTenth;
  vi.spyOn(row(9), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 650, 300, 200));
  vi.spyOn(row(10), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 650, 300, 200));
  submit.mockResolvedValueOnce(acceptance()).mockRejectedValueOnce(new Error("Lost reply"));
  progress.mockReturnValueOnce(blocked.promise);
  const ninth = action(9);
  await press(ninth);
  expect(document.activeElement).toBe(ninth);
  await press(action(10));
  expect(action(10).textContent).toBe("Try again");
  expect(scrollTenth).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
  await act(async () => blocked.resolve(Response.json({ ...operation, status: "failed" })));
  expect(scrollNinth).not.toHaveBeenCalled();
  expect(scrollTenth).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(action(10));
  expect(action(9)).toBe(ninth);
  expect(ninth.textContent).toBe("Try again");
  expect(action(1).textContent).toBe("Evaluate");
  expect(row(9).querySelector('[role="alert"], [aria-live]')).toBeNull();
  expect(status().textContent?.match(/site9\.example/g)).toHaveLength(1);
  const [errorId, descriptionId] = ninth.getAttribute("aria-describedby")!.split(" ");
  const error = document.getElementById(errorId)!;
  expect(row(9).contains(error)).toBe(true);
  expect(error.textContent).toContain("We couldn’t check site9.example.");
  expect(document.getElementById(descriptionId)?.textContent).toContain("Chapel 9");
  await type(next);
  visit++;
  await render();
  await click("Resume draft");
  const retry = action(9);
  expect(retry.textContent).toBe("Try again");
  check.mockResolvedValueOnce(Response.json(found));
  await press(retry);
  expect(document.activeElement).toBe(retry);
  expect(action(9)).toBe(retry);
  expect(retry.textContent).toBe("Show result");
  expect(retry.getAttribute("aria-describedby")).toBe(descriptionId);
  expect(document.getElementById(errorId)).toBeNull();
  expect(action(10).textContent).toBe("Try again");
  expect(submit).toHaveBeenCalledTimes(2);
  expect(field().value).toBe(next);
  expect(field("City name").value).toBe("Harbor");
  const dismiss = row(10).querySelectorAll("button")[1];
  expect(dismiss.textContent).toBe("Dismiss");
  await press(dismiss);
  expect(action(10).textContent).toBe("Evaluate");
  expect(document.activeElement).toBe(action(10));
  expect(action(9).textContent).toBe("Show result");
});

it("reveals the focused candidate’s new error once without scrolling after edits or draft restoration", async () => {
  search.mockResolvedValueOnce(Response.json(Array.from({ length: 9 }, (_, index) => ({
    ...candidate, id: String(index), website: `https://chapel${index + 1}.example/`,
  }))));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const ninth = [...cityResults().querySelectorAll<HTMLButtonElement>("li button")].at(-1)!;
  vi.spyOn(ninth.closest("li")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -65, 300, 200));
  const revealed = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = revealed;
  try {
    submit.mockResolvedValueOnce(acceptance());
    progress.mockResolvedValueOnce(Response.json({ ...operation, status: "failed" }));
    const focus = vi.spyOn(ninth, "focus");
    await act(async () => { ninth.click(); });
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(document.activeElement).toBe(ninth);
    expect(revealed).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
    expect(revealed.mock.contexts[0]).toBe(ninth.closest("li"));
    await type(next);
    visit++;
    await render();
    await click("Resume draft");
    expect(revealed).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(field());
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});

it.each(["failed", "offline"])("keeps View progress focused and its first action reachable when a check is %s", async outcome => {
  await type("https://");
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const delayed = Promise.withResolvers<Response>();
  submit.mockResolvedValueOnce(acceptance());
  progress.mockReturnValueOnce(delayed.promise);
  await click("Evaluate");
  await click("View progress");
  const card = document.getElementById("church-check-grace.example")!;
  expect(document.activeElement).toBe(card);
  await act(async () => {
    if (outcome === "failed") delayed.resolve(Response.json({ ...operation, status: "failed" }));
    else delayed.reject(new Error("Offline"));
  });

  expect(card.className).not.toContain("hidden");
  expect(document.activeElement).toBe(card);
  const retry = card.querySelector("button")!;
  expect(retry.tabIndex).toBe(0);
  expect(retry.textContent).toBe(outcome === "failed" ? "Try again" : "Check again");
  expect(cityResults().querySelector("li button")?.textContent).toBe("View status");
  expect([...host.querySelectorAll("button")].filter(b => b.textContent === retry.textContent)).toEqual([retry]);
  expect(status().textContent?.match(/grace\.example/g)).toHaveLength(1);
  // The card cannot collapse between pointer down (focus change) and click.
  await act(async () => button("Evaluate & add")!.focus());
  expect(card.className).not.toContain("hidden");
  await click("Evaluate & add");
  expect(document.activeElement).toBe(field());
  expect(field().getAttribute("aria-invalid")).toBe("true");
  await click("View status");
  expect(document.activeElement).toBe(card);
  await act(async () => retry.focus());
  expect(card.contains(document.activeElement)).toBe(true);
  if (outcome === "failed") check.mockResolvedValueOnce(Response.json(found));
  else progress.mockResolvedValueOnce(Response.json({ ...operation, status: "saved", churchId: listing.id }));
  await act(async () => retry.click());
  expect(document.activeElement).toBe(card);
  expect(card.textContent).toContain(outcome === "failed" ? "View existing church" : "View church");
  expect(submit).toHaveBeenCalledOnce();
  await click("Dismiss");
  expect(document.activeElement).toBe(field());
  expect(field().value).toBe("https://");
});

it.each(["pending", "saved", "moved"])("keeps focus when automatic recovery removes Check again (%s)", async outcome => {
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const delayed = Promise.withResolvers<Response>();
  submit.mockResolvedValueOnce(acceptance());
  progress.mockReturnValueOnce(delayed.promise);
  await click("Evaluate");
  await click("View progress");
  const card = document.getElementById("church-check-grace.example")!;
  await act(async () => delayed.reject(new Error("Offline")));
  const reconnect = button("Check again")!;
  expect(card.contains(reconnect)).toBe(true);
  await act(async () => reconnect.focus());
  if (outcome === "moved") field().focus();
  progress.mockResolvedValueOnce(outcome === "pending" ? stage("reading")
    : Response.json({ ...operation, status: "saved", churchId: listing.id }));
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(reconnect.isConnected).toBe(false);
  expect(card.textContent).toContain(outcome === "pending" ? "Reading the church website" : "View church");
  expect(document.activeElement).toBe(outcome === "moved" ? field() : card);
  expect(submit).toHaveBeenCalledOnce();
});

it("retains separately visited cards across folding and drops only the replaced or dismissed check", async () => {
  search.mockResolvedValueOnce(Response.json([
    candidate, { ...candidate, website: next, id: "second" }, { ...candidate, website: site + "other", id: "third" },
  ]));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const [first, second, replacement] = cityResults().querySelectorAll<HTMLButtonElement>("li button");
  for (const action of [first, second]) {
    const blocked = Promise.withResolvers<Response>();
    submit.mockReturnValueOnce(blocked.promise);
    await act(async () => action.click());
    expect(action.textContent).toBe("View progress");
    await act(async () => action.click());
    await act(async () => blocked.reject(new Error("Interrupted")));
    expect(action.textContent).toBe("View status");
  }
  await click("Close");
  await click("Add a church");
  const grace = document.getElementById("church-check-grace.example")!;
  const meadow = document.getElementById("church-check-meadow.example")!;
  for (const card of [grace, meadow]) {
    expect(card.className).not.toContain("hidden");
    expect(card.querySelector("button")!.textContent).toBe("Try again");
  }
  submit.mockRejectedValue(new Error("Interrupted"));
  await act(async () => replacement.click());
  expect(replacement.textContent).toBe("Try again");
  expect(first.textContent).toBe("Evaluate");
  expect(second.textContent).toBe("View status");
  expect(meadow.className).not.toContain("hidden");
  await act(async () => meadow.querySelectorAll("button")[1].click());
  expect(second.textContent).toBe("Evaluate");
  await act(async () => second.click());
  expect(second.textContent).toBe("Try again");
  expect(submit).toHaveBeenCalledTimes(4);
});

it("does not pull a reader back after scrolling away from a still-focused candidate", async () => {
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const action = button("Evaluate")!;
  const row = action.closest("li")!;
  const delayed = Promise.withResolvers<Response>();
  submit.mockResolvedValueOnce(acceptance());
  progress.mockReturnValueOnce(delayed.promise);
  await click("Evaluate");
  expect(document.activeElement).toBe(action);
  row.scrollIntoView = vi.fn();
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 1850, 300, 200));
  await act(async () => delayed.resolve(Response.json({ ...operation, status: "failed" })));
  expect(action.textContent).toBe("Try again");
  expect(row.scrollIntoView).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(action);
});

it.each(["dismiss", "website", "row", "scrolled", "moved"])("keeps focus when a city refresh removes a candidate control (%s)", async target => {
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const action = button("Evaluate")!;
  const row = action.closest("li")!;
  if (target === "dismiss") {
    submit.mockRejectedValueOnce(new Error("Lost reply"));
    await click("Evaluate");
    check.mockResolvedValueOnce(Response.json(found));
  }
  const delayed = Promise.withResolvers<Response>();
  search.mockReturnValueOnce(delayed.promise);
  const focusSearch = vi.spyOn(button("Search")!, "focus");
  await click("Search");
  const control = target === "dismiss" ? row.querySelectorAll("button")[1] :
    target === "website" ? row.querySelector("a")! : action;
  control.focus();
  expect(document.activeElement).toBe(control);
  if (target === "moved") field().focus();
  const scrolled = target === "scrolled";
  vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, scrolled ? 1850 : 200, 300, 150));
  const results = target === "dismiss" ? [candidate] : target === "website" ? [{ ...candidate, website: null }] : [];
  await act(async () => delayed.resolve(Response.json(results)));
  await vi.waitFor(() => expect(control.isConnected).toBe(false));
  if (target === "row" || scrolled) {
    expect(document.activeElement).toBe(button("Search"));
    expect(focusSearch).toHaveBeenCalledExactlyOnceWith({ preventScroll: scrolled });
  } else {
    expect(document.activeElement).toBe(target === "moved" ? field() : action);
    expect(focusSearch).not.toHaveBeenCalled();
  }
});

it("clears only an exact failed website when a refreshed city result confirms its listing", async () => {
  const sites = [candidate, { ...candidate, id: "second", name: "Meadow", website: next }];
  search.mockImplementation(async () => Response.json(sites));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  submit.mockRejectedValue(new Error("Lost reply"));
  await click("Evaluate");
  await click("Evaluate");
  await type("newer.example");
  check.mockResolvedValueOnce(Response.json(found)).mockResolvedValueOnce(Response.json({ exists: false }));
  await click("Search");
  await vi.waitFor(() => expect(button("View existing church")).toBeDefined());
  expect(document.getElementById("church-error-grace.example")).toBeNull();
  expect(document.getElementById("church-error-meadow.example")).not.toBeNull();
  expect(field().value).toBe("newer.example");
  expect(submit).toHaveBeenCalledTimes(2);
});

it.each(["unchanged", "retyped"])("refreshes the directory once for two recovered saves when the draft is %s", async draft => {
  submit.mockRejectedValue(new Error("Lost reply"));
  await type(site);
  await click("Evaluate & add");
  await type(next);
  await click("Evaluate & add");
  if (draft === "retyped") {
    await type("newer.example");
    await type(next);
  }
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const sites = [candidate, { ...candidate, id: "second", website: next }];
  search.mockImplementation(async () => Response.json(sites));
  await type("Harbor", "City name");
  for (let i = 0; i < 2; i++) {
    check.mockResolvedValueOnce(Response.json(found))
      .mockResolvedValueOnce(Response.json({ exists: true, churchId: "meadow" }));
    await click("Search");
    await vi.waitFor(() => expect(button("Search")).toBeDefined());
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["churches"], refetchType: "active" });
    expect(directory).toHaveBeenCalledTimes(2);
    expect(metadata).toHaveBeenCalledTimes(2);
    expect(field().value).toBe(draft === "unchanged" ? "" : next);
    expect(button("Try again")).toBeUndefined();
  }
  expect(submit).toHaveBeenCalledTimes(2);
});

it("replaces both pending first reads when a city refresh recovers a saved church", async () => {
  await act(async () => root.render(null));
  client.clear();
  const oldList = Promise.withResolvers<Response>();
  const oldMeta = Promise.withResolvers<Response>();
  directory.mockClear().mockReturnValueOnce(oldList.promise).mockResolvedValueOnce(Response.json({
    page: 1, pageSize: 50, total: 1,
    items: [{
      ...listing, city: "Harbor", state: "North", latitude: null, longitude: null, confessionAdopted: false,
      denomination: { label: null, confidence: null, signals: [] }, status: "recommended",
      coverageRatio: null, badges: [], serviceTimes: [],
    }],
  }));
  const refreshed = { states: ["North"], denominations: [], totals: { overall: 1 } };
  metadata.mockClear().mockReturnValueOnce(oldMeta.promise).mockResolvedValueOnce(Response.json(refreshed));
  await render();
  await click("Add a church");
  submit.mockRejectedValueOnce(new Error("Lost reply"));
  await type(site);
  await click("Evaluate & add");
  await type(next);
  await type("Harbor", "City name");
  check.mockResolvedValueOnce(Response.json(found));
  await click("Search");
  await vi.waitFor(() => expect(button("View existing church")).toBeDefined());
  expect(directory).toHaveBeenCalledTimes(2);
  expect(metadata).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(host.querySelector("[data-church-list]")?.textContent).toContain(listing.name));
  await act(async () => {
    oldList.resolve(Response.json({ page: 1, pageSize: 50, total: 0, items: [] }));
    oldMeta.resolve(Response.json({ states: [], denominations: [], totals: { overall: 0 } }));
  });
  expect(host.querySelector("[data-church-list]")?.textContent).toContain(listing.name);
  expect(client.getQueryData(["churches", "meta"])).toEqual(refreshed);
  expect(field().value).toBe(next);
  expect(submit).toHaveBeenCalledOnce();
});

it("does not let an older city refresh replace a newer evaluation failure", async () => {
  const invalidate = vi.spyOn(client, "invalidateQueries");
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  const delayed = Promise.withResolvers<Response>();
  search.mockReturnValueOnce(delayed.promise);
  await click("Search");
  submit.mockResolvedValueOnce(acceptance());
  progress.mockResolvedValueOnce(Response.json({ ...operation, status: "failed" }));
  await click("Evaluate");
  check.mockResolvedValueOnce(Response.json(found));
  await act(async () => delayed.resolve(Response.json([candidate])));
  await vi.waitFor(() => expect(button("Search")).toBeDefined());
  expect(document.getElementById("church-retry-grace.example")).not.toBeNull();
  expect(button("View existing church")).toBeUndefined();
  expect(invalidate).not.toHaveBeenCalled();
});

it("leaves the directory alone for unrelated listings and checks started after a city search", async () => {
  const delayed = Promise.withResolvers<Response>();
  const pending = Promise.withResolvers<Response>();
  search.mockReturnValueOnce(delayed.promise);
  submit.mockReturnValueOnce(pending.promise);
  await type("Harbor", "City name");
  await click("Search");
  await type(site);
  await click("Evaluate & add");
  check.mockResolvedValueOnce(Response.json(found))
    .mockResolvedValueOnce(Response.json({ exists: true, churchId: "meadow" }));
  await act(async () => delayed.resolve(Response.json([candidate, { ...candidate, id: "other", website: next }])));
  await vi.waitFor(() => expect(button("View")).toBeDefined());
  expect(button("View existing church")).toBeUndefined();
  expect(button("View progress")).toBeDefined();
  expect(field().value).toBe(site);
  expect(directory).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(Response.json(listing)));
  expect(directory).toHaveBeenCalledTimes(2);
  expect(button("View church")).toBeDefined();
});

it.each(["city", "website"])("keeps one server-reported check and a separate clock from the %s form", async path => {
  if (path === "city") {
    await type("Harbor", "City name");
    await click("Search");
    await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  } else {
    await type(site);
  }

  vi.useFakeTimers({ now: new Date(operation.startedAt) });
  submit.mockResolvedValueOnce(acceptance());
  progress.mockImplementation(async () => stage("reading"));
  await click(path === "city" ? "Evaluate" : "Evaluate & add");
  const checks = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("/api/churches/check?"));
  if (path === "city") expect(new Headers(checks[0][1]?.headers).has("X-Church-Progress")).toBe(false);
  expect(new Headers(checks.at(-1)![1]?.headers).get("X-Church-Progress")).toBe("join");
  const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  expect(new Headers(post?.[1]?.headers).get("Prefer")).toBe("respond-async");
  const [url, request] = progress.mock.calls[0];
  expect(String(url)).toBe(`/api/web/churches/status?operationId=${operation.operationId}&website=grace.example`);
  expect(new Headers(request?.headers).get("X-Church-Receipt")).toBe(receipt);
  expect(request?.cache).toBe("no-store");
  expect(status().getAttribute("aria-live")).toBe("polite");
  expect(status().textContent).toContain("Reading the church website");
  expect(host.textContent).toContain("return to Church Finder in this tab");
  await type(next);
  await click("Close");
  expect(document.activeElement).toBe(button("Add a church"));
  expect(button("Add a church")?.getAttribute("aria-expanded")).toBe("false");
  const card = document.getElementById("church-check-grace.example")!;
  const live = status();
  const changes = vi.fn();
  const observer = new MutationObserver(changes);
  observer.observe(live, { childList: true, subtree: true, characterData: true });
  let elapsed = 0;
  for (const [width, seconds] of [[360, 5], [768, 30], [1024, 120], [360, 120]]) {
    vi.stubGlobal("innerWidth", width);
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    await advance(seconds - elapsed);
    elapsed = seconds;
    expect(document.getElementById(card.id)).toBe(card);
    expect(card.closest("[hidden]")).toBeNull();
    expect(card.textContent).toContain("Reading the church website");
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(status()).toBe(live);
    expect(live.contains(timer())).toBe(false);
    expect(timer()?.getAttribute("aria-live")).toBe("off");
    expect(timer()?.textContent).toBe(`${seconds} seconds elapsed`);
  }
  observer.disconnect();
  expect(changes).not.toHaveBeenCalled();
  progress.mockImplementation(async () => stage("reviewing"));
  await advance(4);
  expect(status().textContent).toContain("Reviewing beliefs");
  visit++;
  await render();
  expect(status().textContent).toContain("Reviewing beliefs");
  expect(timer()?.textContent).toBe("124 seconds elapsed");
  progress.mockImplementation(async () => stage("saving"));
  await advance(8);
  expect(status().textContent).toContain("Saving the listing");
  progress.mockResolvedValueOnce(Response.json({ ...operation, status: "saved", churchId: listing.id }));
  await advance(3);
  expect(status().textContent).toContain("grace.example is ready.");
  expect(timer()).toBeNull();
  const reads = progress.mock.calls.length;
  await advance(12);
  expect(progress).toHaveBeenCalledTimes(reads);
  expect(submit).toHaveBeenCalledOnce();
  expect(JSON.stringify(sessionStorage)).not.toContain(receipt);
  await click("Resume draft");
  expect(field().value).toBe(next);
  expect(document.activeElement).toBe(field());
  expect(button("Add a church")?.getAttribute("aria-expanded")).toBe("true");
  await click("View church");
  expect(window.location.search).toBe("?church=listed");
  expect(field().value).toBe(next);
});

it("joins a dropped acknowledgment, distinguishes offline from failure, and rechecks before retry", async () => {
  vi.useFakeTimers({ now: new Date(operation.startedAt) });
  submit.mockRejectedValueOnce(new Error("Interrupted"));
  check.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(Response.json({
    exists: false, pending: true, operationId: operation.operationId, receipt,
  }));
  progress.mockRejectedValueOnce(new Error("Disconnected"));
  await type(site);
  await click("Evaluate & add");
  expect(status().textContent).toContain("lost the connection");
  expect(button("Check again")).toBeDefined();
  expect(button("Try again")).toBeUndefined();
  await type(next);
  const delayed = Promise.withResolvers<Response>();
  progress.mockReturnValueOnce(delayed.promise);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(status().textContent).toContain("Checking for an update");
  await act(async () => delayed.resolve(Response.json({ ...operation, status: "failed", error: "private diagnostics" })));
  expect(status().textContent).toContain("couldn’t complete the evaluation");
  expect(host.textContent).not.toContain("private diagnostics");
  expect(button("Check again")).toBeUndefined();
  await advance(12);
  expect(progress).toHaveBeenCalledTimes(2);
  check.mockResolvedValueOnce(Response.json(found));
  await click("Try again");
  expect(button("View existing church")).toBeDefined();
  expect(field().value).toBe(next);
  expect(submit).toHaveBeenCalledOnce();
});

it("recovers a hanging acknowledgment with reads only", async () => {
  vi.useFakeTimers({ now: new Date(operation.startedAt) });
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    window.setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  const lost = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(lost.promise);
  check.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(Response.json({
    exists: false, pending: true, operationId: operation.operationId, receipt,
  }));
  progress.mockResolvedValueOnce(stage("reading"));
  await type(site);
  await click("Evaluate & add");
  const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  post?.[1]?.signal?.addEventListener("abort", () => lost.reject(new Error("Timed out")));
  await advance(14);
  expect(host.textContent).toContain("Keep this page open.");
  expect(progress).not.toHaveBeenCalled();
  await advance(1);
  expect(status().textContent).toContain("Reading the church website");
  expect(check).toHaveBeenCalledTimes(2);
  expect(submit).toHaveBeenCalledOnce();
});

it("keeps a completed link through another website's failed preflight and reload", async () => {
  submit.mockResolvedValueOnce(acceptance());
  progress.mockResolvedValueOnce(Response.json({ ...operation, status: "saved", churchId: listing.id }));
  await type(site);
  await click("Evaluate & add");
  expect(button("View church")).toBeDefined();

  check.mockRejectedValueOnce(new Error("Disconnected")).mockRejectedValueOnce(new Error("Disconnected"));
  await type(next);
  await click("Evaluate & add");
  expect(button("Check again")).toBeDefined();
  expect(button("View church")).toBeDefined();

  visit++;
  await render();
  await click("Resume draft");
  expect(field().value).toBe(next);
  await click("View church");
  expect(window.location.search).toBe("?church=listed");
  expect(submit).toHaveBeenCalledOnce();
});

it("preflights and submits a corrected URL on the same host after a failed evaluation", async () => {
  submit.mockResolvedValueOnce(acceptance());
  progress.mockResolvedValueOnce(Response.json({ ...operation, status: "failed" }));
  await type(site + "bad");
  await click("Evaluate & add");
  expect(button("Try again")).toBeDefined();
  await type(site + "good");
  await click("Evaluate & add");
  const checks = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("/api/churches/check?"));
  const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
  expect(checks).toHaveLength(2);
  expect(new URL(String(checks[1][0]), location.href).searchParams.get("website")).toBe(site + "good");
  expect(posts).toHaveLength(2);
  expect(JSON.parse(String(posts[1][1]?.body))).toEqual({ website: site + "good" });
  expect(button("View church")).toBeDefined();
  expect(button("Try again")).toBeUndefined();
});

it("checks by website after an unavailable receipt and never displays another operation's result", async () => {
  vi.useFakeTimers({ now: new Date(operation.startedAt) });
  submit.mockResolvedValueOnce(acceptance());
  progress.mockResolvedValueOnce(Response.json({
    ...operation, operationId: "03b54724-f5ef-47a0-91f4-b50721d5f775", status: "saved", churchId: "unrelated",
  }));
  await type(site);
  await click("Evaluate & add");
  expect(button("View church")).toBeUndefined();
  expect(button("Try again")).toBeUndefined();
  progress.mockResolvedValueOnce(new Response(null, { status: 404 }));
  check.mockResolvedValueOnce(Response.json(found));
  await advance(3);
  await click("View existing church");
  expect(window.location.search).toBe("?church=listed");
  expect(submit).toHaveBeenCalledOnce();
});

it("joins a pending conflict without promising recovery when this tab cannot save the receipt", async () => {
  vi.useFakeTimers({ now: new Date(operation.startedAt) });
  vi.spyOn(Object.getPrototypeOf(sessionStorage) as Storage, "setItem").mockImplementation(() => { throw new Error("Disabled"); });
  const pending = { exists: false, pending: true, operationId: operation.operationId };
  submit.mockResolvedValueOnce(Response.json(pending, { status: 409 }));
  check.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(Response.json({ ...pending, receipt }));
  progress.mockImplementation(async () => stage(null));
  await type(site);
  await click("Evaluate & add");
  await advance(30);
  expect(status().textContent).toContain("Checking this website");
  expect(timer()?.textContent).toBe("30 seconds elapsed");
  expect(host.textContent).toContain("Keep this page open.");
  expect(host.textContent).not.toContain("return to Church Finder");
  expect(host.textContent).not.toContain("Reading the church website");
  progress.mockResolvedValueOnce(stage("saving"));
  await advance(3);
  expect(status().textContent).toContain("Saving the listing");
  expect(status().textContent).not.toContain("Reviewing beliefs");
  expect(submit).toHaveBeenCalledOnce();
});

it("restores the same receipt only for its owner and ignores a late status from the prior visit", async () => {
  submit.mockResolvedValueOnce(acceptance());
  const delayed = Promise.withResolvers<Response>();
  progress.mockReturnValueOnce(delayed.promise);
  await type(site);
  await click("Evaluate & add");
  await type(next);
  auth.user = { $id: "taylor" };
  await render();
  expect(status().textContent).toBe("");
  expect(button("Resume draft")).toBeUndefined();
  expect(progress).toHaveBeenCalledOnce();
  progress.mockResolvedValueOnce(Response.json({ ...operation, status: "saved", churchId: listing.id }));
  auth.user = { $id: "robin" };
  await render();
  await act(async () => delayed.resolve(Response.json({ ...operation, status: "failed" })));
  expect(button("View church")).toBeDefined();
  expect(button("Try again")).toBeUndefined();
  expect(progress).toHaveBeenCalledTimes(2);
  expect(new Headers(progress.mock.calls[1][1]?.headers).get("X-Church-Receipt")).toBe(receipt);
  await click("Resume draft");
  expect(field().value).toBe(next);
  expect(submit).toHaveBeenCalledOnce();
});

it("shares one check between a city result and an equivalent domain, including a collapsed panel", async () => {
  const pending = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(pending.promise);
  await type("Harbor", "City name");
  await type("North", "State name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  await act(async () => { button("Evaluate")!.click(); button("Evaluate")!.click(); });
  await click("Close");
  await click("Add a church");
  expect(document.querySelectorAll('input[aria-label="Church website"]')).toHaveLength(1);
  await type("http://Grace.example/about");
  await click("View progress");
  expect(document.activeElement?.textContent).toContain("grace.example");
  expect(submit).toHaveBeenCalledTimes(1);
  await type(next);
  field().focus();
  await act(async () => pending.resolve(Response.json(listing)));
  expect(field().value).toBe(next);
  expect(document.activeElement).toBe(field());
  expect(button("View church")).toBeDefined();

  visit++;
  await render();
  expect(field()).toBeNull();
  await click("Resume draft");
  expect(field().value).toBe(next);
  expect(document.activeElement).toBe(field());
  expect(field("City name").value).toBe("Harbor");
  expect(field("State name").value).toBe("North");
  expect(host.textContent).toContain("Selected church");
  await click("View church");
  expect(window.location.search).toBe("?church=listed");
  expect(field().value).toBe(next);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledTimes(1);
});

it("turns a listing conflict into a single result even when directory filters exclude it", async () => {
  submit.mockResolvedValueOnce(Response.json({ ...found, error: "Church already exists" }, { status: 409 }));
  await type(site);
  await click("Evaluate & add");
  expect(field().value).toBe("");
  expect(host.textContent).not.toContain("Church already exists");
  expect(button("Try again")).toBeUndefined();
  await click("View existing church");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.textContent).toContain(listing.name);
  });
  expect(window.location.search).toBe("?church=listed");
});

it("checks a lost acknowledgment after returning and never submits a recovered website", async () => {
  const lost = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(lost.promise);
  await type(site);
  await click("Evaluate & add");
  const operationId = "active-operation";
  check.mockResolvedValueOnce(Response.json({ exists: false, pending: true, operationId }));
  await act(async () => lost.reject(new Error("Connection interrupted")));
  expect(button("Try again")).toBeUndefined();
  expect(JSON.stringify(sessionStorage)).toContain(operationId);
  check.mockResolvedValueOnce(Response.json(found));
  visit++;
  await render();
  expect(button("Resume draft")).toBeUndefined();
  expect(field().value).toBe("");
  expect(button("View existing church")).toBeDefined();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("withholds retry after uncertain replies until the server confirms that no listing or check exists", async () => {
  submit.mockResolvedValueOnce(Response.json({}));
  check.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(Response.json({ exists: true }));
  await type(site);
  await click("Evaluate & add");
  expect(field().value).toBe(site);
  expect(button("Try again")).toBeUndefined();
  await click("Check again");
  expect(button("Try again")).toBeDefined();
  await type(next);
  check.mockResolvedValueOnce(Response.json(found));
  await click("Try again");
  expect(button("View existing church")).toBeDefined();
  expect(field().value).toBe(next);
  expect(submit).toHaveBeenCalledTimes(1);
});

it("keeps later edits even after retyping the submitted address", async () => {
  const pending = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(pending.promise);
  await type(site);
  await click("Evaluate & add");
  await type(next);
  await type(site);
  await act(async () => pending.resolve(Response.json(listing)));
  expect(field().value).toBe(site);
  visit++;
  await render();
  await click("Discard draft");
  expect(field().value).toBe("");
  expect(button("View church")).toBeDefined();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("isolates drafts, late results and search replies across accounts, guests and sign-out", async () => {
  const delayed = Promise.withResolvers<Response>();
  const oldSearch = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(delayed.promise);
  search.mockReturnValueOnce(oldSearch.promise);
  await type("Harbor", "City name");
  await click("Search");
  await type(site);
  await click("Evaluate & add");
  auth.loading = true;
  await render();
  expect(field().closest("[hidden]")).not.toBeNull();
  auth.loading = false;
  auth.user = null;
  await render();
  expect(field().value).toBe("");
  await type(next);
  auth.user = { $id: "taylor" };
  await render();
  await act(async () => {
    delayed.resolve(Response.json(listing));
    oldSearch.resolve(Response.json([candidate]));
  });
  expect(field().value).toBe("");
  expect(button("View church")).toBeUndefined();
  expect(button("Evaluate")).toBeUndefined();
  auth.user = null;
  auth.draftGeneration = "two";
  await render();
  expect(button("Resume draft")).toBeUndefined();
  expect(field().value).toBe("");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("uses an exact saved listing after completing a different website on the same domain", async () => {
  check.mockResolvedValueOnce(Response.json({ exists: true, churchId: "old" }))
    .mockResolvedValueOnce(Response.json(found));
  await type(site + "first");
  await click("Evaluate & add");
  await type(site + "second");
  await click("Evaluate & add");
  await click("View existing church");
  expect(window.location.search).toBe("?church=listed");
  expect(submit).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledTimes(2);
});

it("keeps a known city listing usable while another address on that host is uncertain", async () => {
  check.mockResolvedValueOnce(Response.json(found))
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockRejectedValueOnce(new Error("Disconnected"));
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("View")).toBeDefined());
  await type(site + "second");
  await click("Evaluate & add");
  expect(button("Check again")).toBeDefined();
  expect(button("View")).toBeDefined();
  await click("Check again");
  expect(button("Try again")).toBeDefined();
  await click("View");
  expect(window.location.search).toBe("?church=listed");
  expect(field().value).toBe(site + "second");
  expect(submit).not.toHaveBeenCalled();
});

it("focuses Resume when a result is dismissed before opening a saved draft", async () => {
  await type(site);
  await click("Evaluate & add");
  await type(next);
  visit++;
  await render();
  button("Dismiss")!.focus();
  await click("Dismiss");
  expect(document.activeElement).toBe(button("Resume draft"));
  await click("Resume draft");
  expect(field().value).toBe(next);
});

it("keeps a newer city search and website when an earlier request completes late", async () => {
  const delayed = Promise.withResolvers<Response>();
  search.mockReturnValueOnce(delayed.promise);
  await type("First", "City name");
  await click("Search");
  await type("Harbor", "City name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  await type(next);
  await act(async () => delayed.resolve(Response.json([])));
  expect(field("City name").value).toBe("Harbor");
  expect(field().value).toBe(next);
  expect(button("Evaluate")).toBeDefined();
  expect(submit).not.toHaveBeenCalled();
});

it("confirms an uncertain earlier check on return before allowing another POST", async () => {
  submit.mockRejectedValueOnce(new Error("Unavailable"));
  await type(site);
  await click("Evaluate & add");
  expect(button("Try again")).toBeDefined();
  const delayed = Promise.withResolvers<Response>();
  check.mockReturnValueOnce(delayed.promise);
  visit++;
  await render();
  await click("Resume draft");
  await click("View progress");
  expect(button("Try again")).toBeUndefined();
  await act(async () => delayed.resolve(Response.json(found)));
  expect(button("View existing church")).toBeDefined();
  expect(field().value).toBe("");
  expect(submit).toHaveBeenCalledTimes(1);
});

it("requires a successful identity check before offering a guest draft", async () => {
  auth.user = null;
  await render();
  await type(site);
  auth.identityUnavailable = true;
  await render();
  expect(field().closest("[hidden]")).not.toBeNull();
  expect(button("Resume draft")).toBeUndefined();
  expect(host.textContent).toContain("We couldn’t check who is using this tab");
  auth.refresh.mockClear();
  await click("Try again");
  expect(auth.refresh).toHaveBeenCalledOnce();
  auth.identityUnavailable = false;
  auth.user = { $id: "new-account" };
  await render();
  expect(field().value).toBe("");
  expect(button("Resume draft")).toBeUndefined();
  expect(submit).not.toHaveBeenCalled();
});

it("retires a missing saved result and checks again before another submission", async () => {
  check.mockResolvedValueOnce(Response.json({ exists: true, churchId: "gone" }));
  await type(site);
  await click("Evaluate & add");
  await click("View existing church");
  await vi.waitFor(() => expect(button("Try again")).toBeDefined());
  expect(button("View existing church")).toBeUndefined();
  check.mockResolvedValueOnce(Response.json(found));
  await click("Try again");
  expect(button("View existing church")).toBeDefined();
  expect(submit).not.toHaveBeenCalled();
});
