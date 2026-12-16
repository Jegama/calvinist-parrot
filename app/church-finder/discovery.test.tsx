// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
const search = vi.fn(async () => Response.json([candidate]));
const directory = vi.fn(async () => Response.json({ items: [], total: 0 }));
const field = (name = "Church website") => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
const button = (label: string) => [...document.querySelectorAll("button")].find(b => b.textContent === label);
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
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path.startsWith("/api/churches/search?")) return search();
    if (path.startsWith("/api/churches/check?")) return check();
    if (path === "/api/web/churches" && init?.method === "POST") return submit();
    if (path === "/api/churches/meta") return Response.json({ states: [], denominations: [] });
    if (path === "/api/churches/listed") return Response.json(listing);
    if (path === "/api/churches/gone") return new Response(null, { status: 404 });
    if (path.startsWith("/api/churches?")) return directory();
    throw new Error("Unexpected request " + path);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render();
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("shares one check between a city result and an equivalent domain, including a collapsed panel", async () => {
  const pending = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(pending.promise);
  await click("Add a church to our directory");
  await type("Harbor", "City name");
  await type("North", "State name");
  await click("Search");
  await vi.waitFor(() => expect(button("Evaluate")).toBeDefined());
  await act(async () => { button("Evaluate")!.click(); button("Evaluate")!.click(); });
  await click("Add a church to our directory");
  await click("Add a church to our directory");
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
