// @vitest-environment jsdom

import { act } from "react";
import { webcrypto } from "node:crypto";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { chatLogoutCookie, questionDraftKey } from "@/lib/question-draft";
import ProfilePage from "./page";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => window.location.pathname }));
vi.mock("@/components/MarkdownWithBibleVerses", () => ({ MarkdownWithBibleVerses: () => null }));

const session = {
  authenticated: true,
  user: { $id: "reader", name: "Fictional reader", email: "reader@example.test", labels: [] },
};
const overview = {
  profile: { id: "profile-id", appwriteUserId: session.user.$id, displayName: session.user.name, denomination: "reformed-baptist" },
  church: null, questions: [],
};
const profileKey = ["profile-overview", session.user.$id];
const draftKey = questionDraftKey(session.user.$id)!;
const transport = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

const button = (text: string) => Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === text)!;
const click = (text: string) => act(async () => button(text).click());
const visibleText = () => Array.from(host.children).filter(node => getComputedStyle(node).display !== "none")
  .map(node => node.textContent).join("");
const denomination = () => host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
const choosePresbyterian = () => act(async () => {
  denomination().dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const transition = (type: "pagehide" | "pageshow") => act(async () => {
  window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
});
const visibility = (hidden: boolean) => act(async () => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new Event("visibilitychange"));
});
const windowEvent = (event: "blur" | "focus") => act(async () => {
  window.dispatchEvent(new Event(event));
});
const typeInput = (input: HTMLInputElement, value: string) => act(async () => {
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const routes = ["client navigation", "cached Back", "tab switch", "window switch"] as const;
const navigate = (route: typeof routes[number], leaving: boolean) => {
  if (route === "cached Back") return transition(leaving ? "pagehide" : "pageshow");
  if (route === "tab switch") return visibility(leaving);
  if (route === "window switch") return windowEvent(leaving ? "blur" : "focus");
  return visit(leaving ? "/church-finder" : "/profile");
};
function HeaderName() {
  const { displayName } = useAuth();
  return <header>{displayName}</header>;
}

const visit = (path = "/profile") => act(async () => {
  window.history.replaceState(null, "", path);
  root.render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <HeaderName />
        {path === "/profile" ? <ProfilePage /> : <main>Church Finder</main>}
      </AuthProvider>
    </QueryClientProvider>,
  );
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", transport);
  transport.mockReset().mockResolvedValueOnce(Response.json(session));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(profileKey, overview);
  window.sessionStorage.setItem(draftKey, "Fictional question");
  await visit();
  expect(host.textContent).toContain(session.user.name);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  document.body.hidden = false;
  Reflect.deleteProperty(document, "hidden");
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
  window.localStorage?.clear();
  document.cookie = chatLogoutCookie + "=; Path=/; Max-Age=0";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("keeps a dropped sign-out pending through the session check and retries only on request", async () => {
  const request = Promise.withResolvers<Response>();
  const lookup = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(request.promise).mockReturnValueOnce(lookup.promise);
  const signOut = button("Sign out");
  await act(async () => { signOut.click(); signOut.click(); });
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Signing out…");
  expect(visibleText()).not.toContain(session.user.name);
  expect(transport).toHaveBeenCalledTimes(2);
  await act(async () => request.reject(new TypeError("Disconnected")));
  expect(transport).toHaveBeenLastCalledWith("/api/auth/me", expect.objectContaining({ cache: "no-store" }));
  expect(visibleText()).toBe("Signing out…");
  await act(async () => lookup.resolve(Response.json(session)));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("You’re still signed in");
  expect(document.activeElement).toBe(button("Retry sign-out"));
  expect(visibleText()).not.toContain(session.user.email);
  expect(window.sessionStorage.getItem(draftKey)).toBe("Fictional question");
  expect(client.getQueryData(profileKey)).toEqual(overview);
  expect(router.replace).not.toHaveBeenCalled();

  transport.mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({ success: true }));
  await click("Retry sign-out");
  expect(transport).toHaveBeenLastCalledWith("/api/auth/logout", expect.objectContaining({ method: "POST" }));
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(window.sessionStorage.getItem(draftKey)).toBeNull();
  expect(host.textContent).toBe("");
});

it("keeps an uncertain exit private through reload and checks again without another POST", async () => {
  transport.mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click("Sign out");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t confirm sign-out");
  expect(document.activeElement).toBe(button("Check again"));
  expect(visibleText()).not.toContain(session.user.email);
  expect(client.getQueryData(profileKey)).toEqual(overview);
  expect(window.sessionStorage.getItem(draftKey)).toBe("Fictional question");

  await act(async () => root.render(null));
  transport.mockRejectedValueOnce(new TypeError("Offline"));
  await visit();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t confirm sign-out");
  expect(router.replace).not.toHaveBeenCalled();
  transport.mockResolvedValueOnce(Response.json({ authenticated: false }));
  await click("Check again");
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/logout")).toHaveLength(1);
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(window.sessionStorage.getItem(draftKey)).toBeNull();
  expect(host.textContent).toBe("");
});

it("rejects contradictory sign-out responses and returns to the account only by choice", async () => {
  await choosePresbyterian();
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click("Save Changes");
  transport.mockResolvedValueOnce(Response.json({ success: false }))
    .mockResolvedValueOnce(Response.json({ ...session, authenticated: false }));
  await click("Sign out");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t confirm sign-out");
  transport.mockResolvedValueOnce(Response.json(session));
  await click("Check again");
  transport.mockResolvedValueOnce(Response.json(session));
  await click("Stay signed in");
  expect(visibleText()).toContain(session.user.email);
  expect(denomination().textContent).toBe("Presbyterian");
  expect(button("Retry save").disabled).toBe(false);
  expect(window.sessionStorage.getItem(draftKey)).toBe("Fictional question");
  expect(Object.keys(window.sessionStorage)).toEqual([draftKey]);
});

it.each([true, false])("does not offer the old retry against a different account (reload %s)", async reload => {
  transport.mockRejectedValueOnce(new TypeError("Offline")).mockRejectedValueOnce(new TypeError("Offline"));
  await click("Sign out");
  await settle();
  expect(JSON.stringify(window.sessionStorage)).not.toContain(session.user.email);
  transport.mockResolvedValueOnce(Response.json({ authenticated: true, user: { $id: "another-reader" } }));
  if (reload) {
    await act(async () => root.render(null));
    await visit();
  } else {
    await click("Check again");
  }
  await vi.waitFor(async () => {
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("account may have changed");
  });
  expect(host.textContent).not.toContain(session.user.email);
  expect(button("Retry sign-out")).toBeUndefined();
  expect(document.activeElement).toBe(button("Open current profile"));
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/logout")).toHaveLength(1);
});

it.each(["Retry sign-out", "Stay signed in"])("rechecks before applying %s to a different account", async choice => {
  transport.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValueOnce(Response.json(session));
  await click("Sign out");
  transport.mockResolvedValueOnce(Response.json({ authenticated: true, user: { $id: "another-reader" } }));
  await click(choice);
  expect(button("Retry sign-out")).toBeUndefined();
  expect(host.textContent).not.toContain(session.user.email);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("account may have changed");
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/logout")).toHaveLength(1);
});

it.each(["Stay signed in", "Retry sign-out", "Check again", "lost receipt"].flatMap(action =>
  routes.map(route => ({ action, route })),
))("discards a held $action read across navigation ($route)", async ({ action, route }) => {
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  transport.mockRejectedValueOnce(new TypeError("Offline"));
  if (action !== "lost receipt") {
    if (action === "Check again") transport.mockRejectedValueOnce(new TypeError("Offline"));
    else transport.mockResolvedValueOnce(Response.json(session));
    await click("Sign out");
  }
  transport.mockReturnValueOnce(first.promise);
  await click(action === "lost receipt" ? "Sign out" : action);
  await navigate(route, true);
  transport.mockReturnValueOnce(second.promise);
  await navigate(route, false);
  expect(visibleText()).toBe("Checking sign-out…");
  expect(transport.mock.calls.at(-1)?.[0]).toBe("/api/auth/me");
  await act(async () => first.resolve(Response.json(action === "lost receipt" ? { authenticated: false } : session)));
  expect(visibleText()).toBe("Checking sign-out…");
  expect(window.sessionStorage.getItem(draftKey)).toBe("Fictional question");
  await act(async () => second.resolve(Response.json({ authenticated: true, user: { $id: "different" } })));
  expect(visibleText()).toContain("account may have changed");
  expect(host.textContent).not.toContain(session.user.name);
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/logout")).toHaveLength(1);
});

it("preserves an actual sign-out across navigation without a second submission", async () => {
  const request = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(request.promise);
  await click("Sign out");
  await visit("/church-finder");
  await visit();
  await windowEvent("blur");
  await transition("pagehide");
  await visibility(true);
  await visibility(false);
  await transition("pageshow");
  await windowEvent("focus");
  expect(visibleText()).toBe("Signing out…");
  expect(transport).toHaveBeenCalledTimes(2);
  await act(async () => request.resolve(Response.json({ success: true })));
  expect(host.textContent).toBe("");
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(window.sessionStorage.getItem(draftKey)).toBeNull();
});

it("checks a receipt lost in a hidden tab just once on return", async () => {
  const request = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(request.promise);
  await click("Sign out");
  await windowEvent("blur");
  await visibility(true);
  await transition("pagehide");
  await act(async () => request.reject(new TypeError("Offline")));
  expect(transport).toHaveBeenCalledTimes(2);
  expect(document.body.hidden).toBe(true);
  transport.mockResolvedValueOnce(Response.json(session));
  await transition("pageshow");
  await windowEvent("focus");
  await visibility(false);
  expect(transport.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me", "/api/auth/logout", "/api/auth/me"]);
  expect(visibleText()).toContain("You’re still signed in");
  expect(document.body.hidden).toBe(false);
});

it("retains the same person's pending edits and focus through a window switch", async () => {
  await choosePresbyterian();
  await click("Edit profile");
  const field = host.querySelector<HTMLInputElement>("#firstName")!;
  await act(async () => {
    denomination().focus();
    field.focus();
    field.value = "Fictional";
  });
  expect(visibleText()).toContain(session.user.email);
  expect(transport).toHaveBeenCalledTimes(1);
  await windowEvent("blur");
  expect(document.body.hidden).toBe(false);
  expect(visibleText()).toContain("Profile hidden");
  expect(visibleText()).not.toContain(session.user.name);
  field.blur();
  await visibility(true);
  await transition("pagehide");
  transport.mockResolvedValueOnce(Response.json(session));
  await visibility(false);
  await transition("pageshow");
  await windowEvent("focus");
  expect(transport.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me", "/api/auth/me"]);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Fictional");
  expect(denomination().textContent).toContain("Presbyterian");
  expect(button("Save Changes").disabled).toBe(false);
});

it("leaves an unrelated page available on ordinary window blur and focus", async () => {
  await visit("/church-finder");
  await windowEvent("blur");
  expect(document.body.hidden).toBe(false);
  expect(visibleText()).toContain("Church Finder");
  await windowEvent("focus");
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each(["profile", "verification"])("keeps a newer %s update when an older Profile check finishes", async change => {
  const save = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  if (change === "profile") {
    transport.mockResolvedValueOnce(Response.json({ success: true }));
    await click("Edit profile");
    host.querySelector<HTMLInputElement>("#firstName")!.value = "Robin";
  }
  transport.mockReturnValueOnce(save.promise).mockReturnValueOnce(check.promise);
  await click(change === "profile" ? "Save profile" : "Send verification email");
  await windowEvent("blur");
  await windowEvent("focus");
  expect(transport.mock.calls.at(-1)?.[0]).toBe("/api/auth/me");
  await act(async () => save.resolve(Response.json(change === "profile"
    ? { ...overview, profile: { ...overview.profile, displayName: "Robin" } }
    : { verificationEmailSent: true, message: "Verification sent." })));
  expect(visibleText()).toBe("Checking your account…");
  await act(async () => check.resolve(Response.json(session)));
  await settle();
  if (change === "profile") {
    expect(visibleText()).toContain("Profile saved.");
    expect(host.querySelector("header")?.textContent).toBe("Robin");
  } else {
    expect(visibleText()).toContain("Verification sent.");
    expect(button("Resend verification email")).toBeDefined();
  }
});

it.each(["different", "guest", "unknown"])("still checks the account after a newer save (%s)", async next => {
  const save = Promise.withResolvers<Response>();
  const check = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(save.promise).mockReturnValueOnce(check.promise);
  await click("Send verification email");
  await windowEvent("blur");
  await windowEvent("focus");
  await act(async () => save.resolve(Response.json({ verificationEmailSent: true })));
  await act(async () => check.resolve(next === "unknown" ? new Response(null, { status: 503 })
    : Response.json(next === "guest" ? { authenticated: false } : { authenticated: true, user: { $id: "different" } })));
  expect(visibleText()).not.toContain(session.user.name);
  if (next === "different") expect(visibleText()).toContain("account may have changed");
  if (next === "unknown") expect(visibleText()).toContain("Check again");
  if (next === "guest") expect(client.getQueryData(profileKey)).toBeUndefined();
});

it.each(["window switch", "Stay signed in"])("preserves a household name after %s for the same person", async action => {
  const name = () => host.querySelector<HTMLInputElement>('input[placeholder="Household name"]')!;
  await typeInput(name(), "Fictional household");
  expect(button("Create Family Space").disabled).toBe(false);
  if (action === "window switch") {
    await windowEvent("blur");
    transport.mockResolvedValueOnce(Response.json(session));
    await windowEvent("focus");
  } else {
    transport.mockRejectedValueOnce(new TypeError("Offline"))
      .mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json(session));
    await click("Sign out");
    await click("Stay signed in");
  }
  expect(name().value).toBe("Fictional household");
  expect(button("Create Family Space").disabled).toBe(false);
});

it("removes the household draft when another account is detected", async () => {
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Household name"]')!;
  await typeInput(field, "Fictional household");
  await windowEvent("blur");
  transport.mockResolvedValueOnce(Response.json({ authenticated: true, user: { $id: "new-reader" } }));
  await windowEvent("focus");
  expect(visibleText()).toContain("account may have changed");
  expect(field.isConnected).toBe(false);
});

it("returns focus to the child whose birthdate editor was dismissed", async () => {
  const owner = { id: "owner", role: "OWNER" };
  const children = ["Robin", "Pat"].map(name => ({ id: name, displayName: name, isChild: true }));
  await act(async () => {
    client.setQueryData(profileKey, { ...overview, membership: owner, space: { id: "home", members: [owner, ...children] } });
  });
  await settle();
  const triggers = Array.from(host.querySelectorAll("button")).filter(item => item.textContent === "Add birthdate");
  expect(triggers).toHaveLength(2);
  for (const trigger of triggers) {
    await act(async () => { trigger.focus(); trigger.click(); });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    await act(async () => { dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(document.activeElement).toBe(trigger);
  }
});

it("keeps household capacity edits on window return without submitting them", async () => {
  const owner = { id: "fictional-owner", role: "OWNER", assignmentCapacity: 1 };
  const household = { ...overview, membership: owner, space: { id: "home", members: [owner] } };
  await act(async () => { client.setQueryData(profileKey, household); });
  await settle();
  const capacity = () => host.querySelector<HTMLInputElement>('input[type="number"]')!;
  expect(capacity().value).toBe("1");
  await typeInput(capacity(), "7");
  expect(capacity().value).toBe("7");
  // Chromium sends focusout on window loss, before the next tab is active.
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  await act(async () => { capacity().blur(); });
  await windowEvent("blur");
  transport.mockResolvedValueOnce(Response.json(session));
  focus.mockReturnValue(true);
  await windowEvent("focus");
  expect(capacity().value).toBe("7");
  expect(transport.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me", "/api/auth/me"]);
  transport.mockResolvedValueOnce(Response.json({ success: true })).mockResolvedValueOnce(Response.json(household));
  await act(async () => {
    capacity().focus();
    button("Save").focus();
  });
  focus.mockRestore();
  expect(transport.mock.calls[2]).toEqual(["/api/prayer-tracker/members", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ memberId: owner.id, assignmentCapacity: 7 }),
  })]);
  const next = { ...owner, id: "next-owner", assignmentCapacity: 3 };
  await act(async () => {
    client.setQueryData(profileKey, { ...household, membership: next, space: { ...household.space, members: [next] } });
  });
  await settle();
  expect(capacity().value).toBe("3");
});

it("masks a cached document before Back and removes the previous account on a changed sign-out marker", async () => {
  await transition("pagehide");
  expect(document.body.hidden).toBe(true);
  document.cookie = `${chatLogoutCookie}=replacement; Path=/`;
  await transition("pageshow");
  expect(host.textContent).toBe("");
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(window.sessionStorage.getItem(draftKey)).toBeNull();
});

it.each(["same", "different", "guest"].flatMap(next =>
  routes.map(route => ({ next, route })),
))("rechecks Profile and the header on $route after an outage without a logout marker ($next)", async ({ next, route }) => {
  await navigate(route, true);
  expect(transport).toHaveBeenCalledTimes(1);
  const pending = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(pending.promise);
  await navigate(route, false);
  expect(visibleText()).toBe("Checking your account…");
  expect(document.body.hidden).toBe(false);
  await act(async () => pending.reject(new TypeError("Verification unavailable")));
  expect(visibleText()).not.toContain(session.user.email);
  expect(visibleText()).not.toContain(session.user.name);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("We couldn’t check your account");
  expect(client.getQueryData(profileKey)).toEqual(overview);
  transport.mockResolvedValueOnce(Response.json(next === "guest" ? { authenticated: false }
    : next === "different" ? { authenticated: true, user: { $id: "another-reader" } } : session));
  await click("Check again");
  expect(transport.mock.calls.every(([url]) => url === "/api/auth/me")).toBe(true);
  if (next === "same") {
    expect(visibleText()).toContain(session.user.email);
  } else {
    expect(host.textContent).not.toContain(session.user.email);
    expect(client.getQueryData(profileKey)).toBeUndefined();
  }
  expect(window.sessionStorage.getItem(draftKey)).toBe(next === "guest" ? null : "Fictional question");
});

it.each([false, true])("checks a background Profile on first display (pending sign-out %s)", async pending => {
  if (pending) {
    transport.mockRejectedValueOnce(new TypeError("Offline")).mockRejectedValueOnce(new TypeError("Offline"));
    await click("Sign out");
    expect(visibleText()).toContain("couldn’t confirm sign-out");
  }
  await act(async () => root.render(null));
  await visibility(true);
  transport.mockReset();
  await visit();
  expect(transport).not.toHaveBeenCalled();
  transport.mockResolvedValueOnce(Response.json({ authenticated: false }));
  await visibility(false);
  await windowEvent("focus");
  expect(transport.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me"]);
  expect(visibleText()).not.toContain(session.user.email);
  if (pending) expect(window.sessionStorage.getItem(draftKey)).toBeNull();
  else expect(router.replace).toHaveBeenCalledWith("/login");
});

it.each(routes)("restarts a delayed first Profile lookup on %s", async route => {
  await act(async () => root.render(null));
  const initial = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  transport.mockReset().mockReturnValueOnce(initial.promise).mockReturnValueOnce(current.promise);
  await visit();
  await navigate(route, true);
  await navigate(route, false);
  await act(async () => initial.resolve(Response.json(session)));
  expect(visibleText()).not.toContain(session.user.name);
  expect(transport.mock.calls.map(([url]) => url)).toEqual(["/api/auth/me", "/api/auth/me"]);
  await act(async () => current.resolve(Response.json({ authenticated: false })));
  expect(visibleText()).not.toContain(session.user.email);
  expect(router.replace).toHaveBeenCalledWith("/login");
});

it.each(["same", "guest", "different"])("ignores a late %s result from a previous Profile visit", async stale => {
  await visit("/church-finder");
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await visit();
  expect(visibleText()).toBe("Checking your account…");
  await visit("/church-finder");
  expect(visibleText()).toContain("Church Finder");
  await visit();
  expect(transport).toHaveBeenCalledTimes(3);
  await act(async () => first.resolve(Response.json(stale === "guest" ? { authenticated: false }
    : stale === "different" ? { authenticated: true, user: { $id: "other" } } : session)));
  expect(visibleText()).toBe("Checking your account…");
  expect(window.sessionStorage.getItem(draftKey)).toBe("Fictional question");
  await act(async () => second.resolve(Response.json({ authenticated: true, user: { $id: "other" } })));
  expect(visibleText()).toContain("account may have changed");
  expect(host.textContent).not.toContain(session.user.name);
});

it("leaves a Profile-only lookup warning behind but keeps a real sign-out warning across navigation", async () => {
  await visit("/church-finder");
  transport.mockRejectedValueOnce(new TypeError("Offline"));
  await visit();
  expect(visibleText()).toContain("We couldn’t check your account");
  await visit("/church-finder");
  expect(visibleText()).toContain("Church Finder");
  transport.mockResolvedValueOnce(Response.json(session));
  await visit();
  transport.mockRejectedValueOnce(new TypeError("Offline")).mockRejectedValueOnce(new TypeError("Offline"));
  await click("Sign out");
  await visit("/church-finder");
  expect(visibleText()).toContain("We couldn’t confirm sign-out");
  expect(visibleText()).not.toContain("Church Finder");
});

it("keeps a failed choice through refresh and publishes the retry only after its acknowledgement", async () => {
  await choosePresbyterian();
  expect(denomination().textContent).toBe("Presbyterian");
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await click("Save Changes");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("last confirmed choice was Reformed Baptist");
  expect(denomination().textContent).toBe("Presbyterian");
  expect(client.getQueryData(profileKey)).toEqual(overview);
  await act(async () => { client.setQueryData(profileKey, { profile: { ...overview.profile, denomination: "lutheran" } }); });
  await settle();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("last confirmed choice was Lutheran");
  expect(denomination().textContent).toBe("Presbyterian");

  const oldRead = Promise.withResolvers<Response>();
  const retry = Promise.withResolvers<Response>();
  transport.mockResolvedValueOnce(Response.json({ success: true })).mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(retry.promise);
  await click("Edit profile");
  host.querySelector<HTMLInputElement>("#firstName")!.value = "Robin";
  await click("Save profile");
  expect(transport).toHaveBeenLastCalledWith("/api/profile/overview");
  const saveButton = button("Retry save");
  saveButton.focus();
  await click("Retry save");
  expect(denomination().disabled).toBe(true);
  expect(saveButton.textContent).toBe("Saving…");
  expect(saveButton.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(saveButton);
  expect(transport).toHaveBeenLastCalledWith("/api/user-profile", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ denomination: "presbyterian" }),
  }));
  await act(async () => retry.resolve(Response.json({ success: true })));
  await act(async () => oldRead.resolve(Response.json({ ...overview, profile: { ...overview.profile, displayName: "Robin" } })));
  await settle();
  expect(host.querySelector('#denomination-status [role="status"]')?.textContent).toContain("Saved");
  expect(button("Save Changes").disabled).toBe(true);
  expect(client.getQueryData(profileKey)).toMatchObject({ profile: { displayName: "Robin", denomination: "presbyterian" } });
  expect(host.textContent).toContain("Name: Robin");
  expect(host.textContent).toContain("Profile saved.");
  await act(async () => { client.setQueryData(profileKey, { profile: { ...overview.profile, denomination: "anglican" } }); });
  await settle();
  expect(denomination().textContent).toBe("Anglican");
  expect(host.querySelector('#denomination-status')?.textContent).not.toContain("Saved");
  await act(async () => root.render(null));
  transport.mockResolvedValueOnce(Response.json(session));
  await visit();
  expect(denomination().textContent).toBe("Anglican");
});

it("does not announce a malformed reply as saved or restore private data after a late save", async () => {
  await choosePresbyterian();
  transport.mockResolvedValueOnce(Response.json({ success: false }));
  await click("Save Changes");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("couldn’t confirm");
  expect(denomination().textContent).toBe("Presbyterian");
  const save = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(save.promise).mockResolvedValueOnce(Response.json({ success: true }));
  await click("Retry save");
  await click("Sign out");
  await act(async () => save.resolve(Response.json({ success: true })));
  expect(client.getQueryData(profileKey)).toBeUndefined();
});

it("allows resaving the previous preference after a lost receipt, even when it matches the cache", async () => {
  vi.useFakeTimers();
  await choosePresbyterian();
  transport.mockRejectedValueOnce(new TypeError("Lost after commit"));
  await click("Save Changes");
  await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
  await act(async () => { denomination().dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true })); });
  expect(denomination().textContent).toBe("Reformed Baptist");
  expect(button("Retry save").disabled).toBe(false);
  const older = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(older.promise);
  await act(async () => { void client.refetchQueries({ queryKey: profileKey }); });
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click("Retry save");
  expect(transport).toHaveBeenLastCalledWith("/api/user-profile", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ denomination: "reformed-baptist" }),
  }));
  await act(async () => older.resolve(Response.json({
    ...overview, profile: { ...overview.profile, denomination: "presbyterian" }, church: portland,
  })));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(denomination().textContent).toBe("Reformed Baptist");
  expect(savedChurch()?.id).toBe(portland.id);
  expect(host.querySelector('#denomination-status [role="status"]')?.textContent).toContain("Saved");
});

const portland = {
  id: "portland", name: "Grace Church", website: "https://portland.example/", city: "Portland", state: "OR",
  latitude: null, longitude: null, confessionAdopted: false, coverageRatio: null, status: null,
  denomination: { label: null, confidence: null, signals: [] }, badges: [], serviceTimes: [],
};
const salem = { ...portland, id: "salem", website: "https://salem.example/", city: "Salem" };
const selectSalem = "Select Grace Church Salem, OR https://salem.example/";
const savedChurch = () => client.getQueryData<{ church: { id: string } | null }>(profileKey)?.church;
const submissions = () => transport.mock.calls.filter(([url]) => url === "/api/web/churches");
const edits = () => transport.mock.calls.filter(([, init]) => init?.method === "PATCH");

async function suggestWebsite() {
  await click("Change church");
  await click("Add its website.");
  await typeInput(host.querySelector("#church-website")!, "salem.example");
}

async function startWithChurch() {
  await act(async () => { client.setQueryData(profileKey, { ...overview, church: portland }); });
  await settle();
}

it.each(["lost removal", "confirmed removal", "denomination"])("keeps Profile hidden after an account change and late %s reply", async action => {
  await startWithChurch();
  const save = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(save.promise);
  if (action === "denomination") {
    await choosePresbyterian();
    await click("Save Changes");
  } else {
    await click("Remove church");
  }
  transport.mockResolvedValueOnce(Response.json({
    ...overview, profile: { ...overview.profile, appwriteUserId: "someone-else" },
  }));
  await act(async () => { await client.refetchQueries({ queryKey: profileKey }); });
  await settle();
  expect(button("Change church")).toBeUndefined();
  await act(async () => {
    if (action === "lost removal") save.reject(new TypeError("Lost"));
    else save.resolve(Response.json({ success: true }));
  });
  await settle();
  expect(visibleText()).toContain("Your session may have expired");
  expect(visibleText()).not.toContain(portland.website);
});

async function searchGrace() {
  await typeInput(host.querySelector("#church-search")!, "Grace");
  transport.mockResolvedValueOnce(Response.json({ items: [portland, salem], page: 1, pageSize: 5, total: 2 }));
  await click("Search");
  await settle();
}

it("jumps to distant search results from either end of the list without choosing a church", async () => {
  const listings = Array.from({ length: 16 }, (_, id) => ({ ...portland, id: String(id), name: `Grace ${id + 1}` }));
  const result = (page: number) => Response.json({
    items: listings.slice((page - 1) * 5, page * 5), page, pageSize: 5, total: listings.length,
  });
  const controls = (direction: string) =>
    host.querySelectorAll<HTMLButtonElement>(`[aria-label="Go to ${direction} page"]`);
  await click("Choose a church");
  await typeInput(host.querySelector("#church-search")!, "Grace");
  transport.mockResolvedValueOnce(result(1));
  await click("Search");
  await settle();
  expect(controls("last")).toHaveLength(2);
  expect(controls("first")[0].disabled).toBe(true);
  expect(controls("previous")[1].disabled).toBe(true);

  transport.mockResolvedValueOnce(result(4));
  await act(async () => controls("last")[0].click());
  await settle();
  expect(transport).toHaveBeenLastCalledWith("/api/churches?page=4&pageSize=5&q=Grace", expect.anything());
  expect(document.activeElement?.textContent).toContain("Page 4 of 4");
  expect(host.textContent).toContain("16–16 of 16");
  expect(host.textContent).toContain("Grace 16");
  expect(controls("last")[0].disabled).toBe(true);
  expect(controls("next")[1].disabled).toBe(true);

  transport.mockResolvedValueOnce(result(1));
  await act(async () => controls("first")[1].click());
  await settle();
  expect(host.textContent).toContain("1–5 of 16");
  expect(host.textContent).not.toContain("Grace 16");
  expect(edits()).toHaveLength(0);
  expect(submissions()).toHaveLength(0);
});

it.each(["change", "removal"])("allows restoring the previous church after a lost %s reply", async action => {
  await startWithChurch();
  const restore = "Select Grace Church Portland, OR https://portland.example/";
  if (action === "change") {
    await click("Change church");
    await searchGrace();
    expect(button(restore)).toBeUndefined();
  }
  transport.mockRejectedValueOnce(new TypeError("Lost after commit"));
  await click(action === "change" ? selectSalem : "Remove church");
  await settle();
  if (action === "change") await click("Cancel");
  expect(host.textContent).toContain("couldn’t confirm");
  await visit("/church-finder");
  transport.mockResolvedValueOnce(Response.json(session));
  await visit();
  expect(visibleText()).toContain("couldn’t confirm");
  await click("Change church");
  await searchGrace();
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click(restore);
  await settle();
  expect(JSON.parse(String(edits()[1][1]?.body))).toEqual({ expectedProfileId: overview.profile.id, churchId: portland.id });
  expect(host.textContent).not.toContain("couldn’t confirm");
  expect(savedChurch()?.id).toBe(portland.id);
});

it("can clear an unconfirmed first selection", async () => {
  await click("Choose a church");
  await searchGrace();
  transport.mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
  await click(selectSalem);
  await settle();
  await click("Cancel");
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click("Remove church");
  await settle();
  expect(JSON.parse(String(edits()[1][1]?.body))).toEqual({ expectedProfileId: overview.profile.id, churchId: null });
  expect(host.textContent).not.toContain("couldn’t confirm");
});

it("keeps a confirmed removal when an older read spans selection and removal", async () => {
  await click("Choose a church");
  await searchGrace();
  const older = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(older.promise);
  await act(async () => { void client.refetchQueries({ queryKey: profileKey }); });
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click(selectSalem);
  await settle();
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click("Remove church");
  await act(async () => older.resolve(Response.json({
    ...overview, church: salem, profile: { ...overview.profile, denomination: "presbyterian" },
  })));
  await settle();
  expect(savedChurch()).toBeNull();
  expect(denomination().textContent).toBe("Presbyterian");
});

it("searches saved listings and keeps an explicit selection through an older overview response, then clears it", async () => {
  await click("Choose a church");
  await searchGrace();
  expect(transport).toHaveBeenLastCalledWith("/api/churches?pageSize=5&q=Grace", expect.anything());
  expect(host.textContent).toContain("Portland, OR");
  expect(host.textContent).toContain(salem.website);
  expect(savedChurch()).toBeNull();
  expect(edits()).toHaveLength(0);

  const older = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(older.promise);
  await act(async () => { void client.refetchQueries({ queryKey: profileKey }); });
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click(selectSalem);
  expect(transport).toHaveBeenLastCalledWith("/api/user-profile", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ expectedProfileId: overview.profile.id, churchId: salem.id }),
  }));
  await act(async () => older.resolve(Response.json(overview)));
  await settle();
  expect(savedChurch()?.id).toBe(salem.id);
  expect(host.textContent).not.toContain(portland.website);
  expect(document.activeElement).toBe(button("Change church"));

  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click("Remove church");
  await settle();
  expect(JSON.parse(String(edits()[1][1]?.body))).toEqual({ expectedProfileId: overview.profile.id, churchId: null });
  expect(savedChurch()).toBeNull();
  expect(host.textContent).not.toContain(salem.website);
  expect(submissions()).toHaveLength(0);
});

it.each(["duplicate", "conflict", "lost response"])("offers the existing website after a %s and waits for selection", async outcome => {
  await startWithChurch();
  await suggestWebsite();
  const existing = { exists: true, churchId: salem.id };
  transport.mockResolvedValueOnce(Response.json(outcome === "duplicate" ? existing : { exists: false }));
  if (outcome === "conflict") transport.mockResolvedValueOnce(Response.json(existing, { status: 409 }));
  if (outcome === "lost response") {
    transport.mockRejectedValueOnce(new TypeError("Lost reply")).mockResolvedValueOnce(Response.json(existing));
  }
  transport.mockResolvedValueOnce(Response.json(salem));
  await click("Check and add");
  await settle();
  expect(host.textContent).toContain("already in the directory");
  expect(document.activeElement?.textContent).toContain("already in the directory");
  expect(button(selectSalem)).toBeDefined();
  expect(savedChurch()?.id).toBe(portland.id);
  expect(edits()).toHaveLength(0);
  expect(submissions()).toHaveLength(outcome === "duplicate" ? 0 : 1);
  await click("Cancel");
  expect(host.textContent).not.toContain(salem.website);
  expect(savedChurch()?.id).toBe(portland.id);
  expect(JSON.stringify(sessionStorage)).not.toContain("salem");
});

it("rechecks after failure and retries a lost profile save without another evaluation", async () => {
  await startWithChurch();
  await suggestWebsite();
  const operation = { operationId: crypto.randomUUID(), startedAt: new Date().toISOString() };
  const accepted = () => Response.json({
    ...operation, receipt: crypto.randomUUID(), status: "pending", stage: null,
  }, { status: 202 });
  transport.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(accepted())
    .mockResolvedValueOnce(Response.json({ ...operation, status: "failed" }));
  await click("Check and add");
  expect(host.textContent).toContain("couldn’t complete the evaluation");
  expect(document.activeElement?.getAttribute("role")).toBe("status");
  expect(savedChurch()?.id).toBe(portland.id);
  expect(edits()).toHaveLength(0);

  operation.operationId = crypto.randomUUID();
  transport.mockResolvedValueOnce(Response.json({ exists: false })).mockResolvedValueOnce(accepted())
    .mockResolvedValueOnce(Response.json({ ...operation, status: "saved", churchId: salem.id }))
    .mockResolvedValueOnce(Response.json(salem));
  await click("Try again");
  await settle();
  expect(host.textContent).toContain("salem.example is ready");
  expect(document.activeElement?.getAttribute("role")).toBe("status");
  expect(transport.mock.calls.filter(([url]) => String(url).startsWith("/api/churches/check?"))).toHaveLength(2);
  expect(savedChurch()?.id).toBe(portland.id);
  expect(edits()).toHaveLength(0);
  transport.mockRejectedValueOnce(new TypeError("Dropped"));
  await click(selectSalem);
  await settle();
  expect(host.textContent).toContain("couldn’t confirm");
  expect(savedChurch()?.id).toBe(portland.id);
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await click(selectSalem);
  await settle();
  expect(savedChurch()?.id).toBe(salem.id);
  expect(submissions()).toHaveLength(2);
  expect(edits()).toHaveLength(2);
});

it("abandons a pending submission and recovers the result by website without posting twice", async () => {
  await startWithChurch();
  await suggestWebsite();
  const delayed = Promise.withResolvers<Response>();
  transport.mockResolvedValueOnce(Response.json({ exists: false })).mockReturnValueOnce(delayed.promise);
  await click("Check and add");
  expect(submissions()).toHaveLength(1);
  await click("Cancel");
  await act(async () => delayed.resolve(Response.json(salem)));
  expect(savedChurch()?.id).toBe(portland.id);
  expect(host.textContent).not.toContain(salem.website);
  await suggestWebsite();
  transport.mockResolvedValueOnce(Response.json({ exists: true, churchId: salem.id }))
    .mockResolvedValueOnce(Response.json(salem));
  await click("Check and add");
  await settle();
  expect(button(selectSalem)).toBeDefined();
  expect(submissions()).toHaveLength(1);
  expect(edits()).toHaveLength(0);
});
