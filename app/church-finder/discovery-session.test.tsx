// @vitest-environment jsdom
import { act, Activity } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Collapsible } from "@/components/ui/collapsible";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { ChurchDiscoveryPanel } from "./components/church-discovery-panel";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));

const guest = { authenticated: false };
const member = { authenticated: true, user: { $id: "avery" } };
const session = vi.fn(async () => Response.json(guest));
const submit = vi.fn<typeof fetch>();
const site = "https://chapel.example/";
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

function PreviousProfile() {
  const { updateProfile } = useAuth();
  return <button onClick={() => updateProfile("avery", { displayName: "Updated" })}>Finish save</button>;
}
const visit = (path = "/church-finder", cached = false) => act(async () => {
  history.replaceState(null, "", path);
  root.render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <PreviousProfile />
        <Activity mode={path === "/church-finder" ? "visible" : "hidden"}>
          {(path === "/church-finder" || cached) && (
            <Collapsible open>
              <ChurchDiscoveryPanel onChurchCreated={vi.fn()} onChurchView={vi.fn()} onExpand={vi.fn()} missingId={null} />
            </Collapsible>
          )}
        </Activity>
      </AuthProvider>
    </QueryClientProvider>,
  );
});
const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Church website"]')!;
const button = (name: string) => [...host.querySelectorAll("button")].find(item => item.textContent === name)!;
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});
const windowEvent = (type: string) => act(async () => {
  window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
});
const visibility = (hidden: boolean) => act(async () => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (url === "/api/auth/me") return session();
    if (url.startsWith("/api/churches/check?")) return Promise.resolve(Response.json({ exists: false }));
    if (url === "/api/web/churches" && init?.method === "POST") return submit(url, init);
    throw new Error("Unexpected request " + url);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient();
  await visit();
  expect(session).toHaveBeenCalledOnce();
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  document.body.hidden = false;
  Reflect.deleteProperty(document, "hidden");
  vi.restoreAllMocks();
  sessionStorage.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("checks the account before reading a draft after the guide, ignoring an older return", async () => {
  await type(site);
  await visit("/church-finder/guide");
  const slow = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(slow.promise);
  const reads = vi.spyOn(Object.getPrototypeOf(sessionStorage) as Storage, "getItem");
  await visit();
  expect(reads.mock.calls.some(([key]) => key.startsWith("parrot:church-finder:"))).toBe(false);
  expect(button("Resume draft")).toBeUndefined();
  await visit("/church-finder/guide");
  session.mockResolvedValueOnce(Response.json(member));
  await visit();
  await act(async () => slow.resolve(Response.json(guest)));
  expect(button("Resume draft")).toBeUndefined();
  expect(field().value).toBe("");
  expect(submit).not.toHaveBeenCalled();
});

it("leaves an interrupted sign-out to the provider when a different account opens the finder", async () => {
  await act(async () => root.render(null));
  session.mockClear().mockImplementation(async () => Response.json(member));
  sessionStorage.setItem("parrot:pending-sign-out", ":another-account");
  await visit();
  expect(session).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(button("Open current profile")).toBeDefined());
  expect(button("Retry sign-out")).toBeUndefined();
});

it("checks a later visit even when the provider started on a hidden Profile", async () => {
  await act(async () => root.render(null));
  session.mockClear();
  await visibility(true);
  await visit("/profile");
  expect(session).not.toHaveBeenCalled();
  await visibility(false);
  expect(session).toHaveBeenCalledOnce();
  await visit();
  expect(session).toHaveBeenCalledTimes(2);
});

it("ignores a failed finder check after Profile has begun its own confirmation", async () => {
  session.mockResolvedValueOnce(Response.json(member));
  await windowEvent("blur");
  await windowEvent("focus");
  const older = Promise.withResolvers<Response>();
  const profile = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(older.promise).mockReturnValueOnce(profile.promise);
  await windowEvent("blur");
  await windowEvent("focus");
  await visit("/profile");
  expect(host.textContent).toContain("Checking your account");
  await act(async () => older.resolve(new Response(null, { status: 503 })));
  await act(async () => profile.resolve(Response.json(member)));
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toBeNull());
  expect(button("Open current profile")).toBeUndefined();
});

it("does not authorize the prior account when a profile save supersedes confirmation", async () => {
  session.mockResolvedValueOnce(Response.json(member));
  await windowEvent("blur");
  await windowEvent("focus");
  await type(site);
  await visit("/church-finder/guide");
  const slow = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(slow.promise);
  await visit();
  await act(async () => button("Finish save").click());
  await act(async () => slow.resolve(Response.json(guest)));
  expect(button("Resume draft")).toBeUndefined();
  expect(button("Try again")).toBeDefined();
  await act(async () => button("Try again").click());
  expect(field().value).toBe("");
});

it("masks an editor kept alive by client navigation until this visit is confirmed", async () => {
  await type(site);
  await visit("/church-finder/guide", true);
  const slow = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(slow.promise);
  await visit();
  expect(field().closest("[hidden]")).not.toBeNull();
  await act(async () => slow.resolve(Response.json(member)));
  expect(field().value).toBe("");
});

it("restores the original field only when confirmation leaves focus on the document", async () => {
  const original = field();
  original.focus();
  await windowEvent("blur");
  original.blur(); // The browser drops focus when its input is hidden.
  const delayed = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(delayed.promise);
  await windowEvent("focus");
  expect(document.activeElement).toBe(document.body);
  await act(async () => delayed.resolve(Response.json(guest)));
  expect(document.activeElement).toBe(original);

  await windowEvent("blur");
  const other = button("Finish save");
  other.focus();
  await windowEvent("focus");
  expect(document.activeElement).toBe(other);

  original.focus();
  await windowEvent("blur");
  original.blur();
  session.mockResolvedValueOnce(Response.json(member));
  await windowEvent("focus");
  expect(original.isConnected).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

it("masks a guest draft before window, tab and cached returns and rejects a delayed guest check", async () => {
  await type(site);
  const slow = Promise.withResolvers<Response>();
  session.mockReturnValueOnce(slow.promise);
  await windowEvent("blur");
  expect(field().closest("[hidden]")).not.toBeNull();
  await windowEvent("focus");
  expect(field().closest("[hidden]")).not.toBeNull();
  await visibility(true);
  await windowEvent("pagehide");
  session.mockResolvedValueOnce(Response.json(member));
  await visibility(false);
  await windowEvent("pageshow");
  await windowEvent("focus");
  await act(async () => slow.resolve(Response.json(guest)));
  expect(session).toHaveBeenCalledTimes(3);
  expect(field().value).toBe("");
  expect(field().closest("[hidden]")).toBeNull();
});

it("preserves a same-owner draft and pending work when storage is blocked and confirmation needs a retry", async () => {
  vi.spyOn(Object.getPrototypeOf(sessionStorage) as Storage, "setItem").mockImplementation(() => { throw new Error("Disabled"); });
  const pending = Promise.withResolvers<Response>();
  submit.mockReturnValueOnce(pending.promise);
  await type(site);
  await act(async () => button("Evaluate & add").click());
  await type("https://next.example/");
  const original = field();
  await windowEvent("blur");
  session.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await windowEvent("focus");
  expect(button("Try again")).toBeDefined();
  expect(field().closest("[hidden]")).not.toBeNull();
  await act(async () => button("Try again").click());
  expect(field()).toBe(original);
  expect(field().closest("[hidden]")).toBeNull();
  expect(field().value).toBe("https://next.example/");
  await act(async () => pending.resolve(Response.json({ id: "saved", website: site })));
  expect(button("View church")).toBeDefined();
  expect(submit).toHaveBeenCalledOnce();
});
