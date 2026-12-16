// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import PrayerTrackerPage from "./page";

vi.mock("@/hooks/use-auth", () => {
  const session = { user: { $id: "viewer" }, loading: false };
  return { useAuth: () => session };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (url: string) => window.history.replaceState(null, "", url) }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/lib/analytics/engagement-client", () => ({ trackEngagement: vi.fn(async () => {}) }));
vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));

it("opens family details from the name, separately from Edit, and returns focus after Escape", async () => {
  const families = ["Jones", "Rivers"].map(familyName => ({ id: familyName, familyName, children: [] }));
  window.history.replaceState(null, "", "?tab=families");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (path: string) => {
    switch (path) {
      case "/api/prayer-tracker/spaces": return Response.json({ space: { id: "space", spaceName: "Home", members: [] } });
      case "/api/prayer-tracker/sync":
      case "/api/prayer-tracker/rotation/session": return Response.json({ spaceId: "space", version: "first" });
      case "/api/prayer-tracker/requests": return Response.json([
        { id: "one", familyId: "Jones", requestText: "Travel", status: "ACTIVE" },
        { id: "two", familyId: "Rivers", requestText: "Housing", status: "ANSWERED" },
      ]);
      case "/api/prayer-tracker/families": return Response.json(families);
      default: throw new Error(`Unexpected request: ${path}`);
    }
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><PrayerTrackerPage /></QueryClientProvider>));
    const title = container.querySelector<HTMLButtonElement>('button[aria-label="View details for Rivers"]')!;
    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="Edit family Rivers"]')!;
    expect(title.tabIndex).toBe(0);
    expect(edit.tabIndex).toBe(0);
    expect(title.contains(edit)).toBe(false);
    await act(async () => title.click());
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] h2'));
    expect(document.activeElement?.textContent).toBe("Rivers");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("No active requests for Rivers.");
    expect(dialog.textContent).toContain("Answered requests");
    expect(dialog.textContent).toContain("Housing");
    expect(dialog.textContent).not.toContain("Travel");
    expect(dialog.textContent).not.toContain("Mark Answered");
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close family details"]')!.click());
    await vi.waitFor(() => expect(document.activeElement).toBe(title));
    const jones = container.querySelector<HTMLButtonElement>('[aria-label="View details for Jones"]')!;
    await act(async () => jones.click());
    expect(document.activeElement?.textContent).toBe("Jones");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Mark Answered");
    for (const label of ["Edit", "Add a request"]) {
      const trigger = button(label, document.querySelector('[role="dialog"]')!);
      await act(async () => trigger.click());
      expect(document.querySelector("[data-request-sheet] h2")?.textContent)
        .toBe(label === "Edit" ? "Edit request" : "New request for Jones");
      await escapeDialog();
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    }
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(jones));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  }
});

it("syncs a shared session, keeps edits on rename and shows a partner’s receipt", async () => {
  let unavailable: string | null = "/api/prayer-tracker/spaces";
  let name = "Helene";
  let version = "first";
  const family = { id: "family", familyName: "Jones", children: [], lastPrayedBy: { id: "partner", displayName: name } };
  let active = false;
  let selected = true;
  const fetchFixture = vi.fn(async (path: string, init?: RequestInit) => {
    if (unavailable === path) return new Response(null, { status: 503 });
    const members = [{ id: "partner", displayName: name, role: "OWNER" }];
    switch (path) {
      case "/api/prayer-tracker/sync": return Response.json({ spaceId: "space", version, nameVersion: name });
      case "/api/prayer-tracker/spaces": return Response.json({ space: { id: "space", spaceName: "Household", members } });
      case "/api/prayer-tracker/rotation/session": {
        if (init?.method === "POST") active = true;
        if (init?.method === "PATCH") selected = JSON.parse(String(init.body)).selected;
        return Response.json({
          version, spaceId: "space",
          rotation: active ? { id: "session", startedById: "partner", createdAt: "2026-01-01T09:00:00Z", plan: {
            families: [{ id: "family", memberId: "partner", requestIds: [] }], personal: [{ id: "request", selected }],
          } } : null,
          receipt: version === "confirmed" ? {
            confirmedAt: "2026-01-01T10:00:00Z", confirmedById: "partner", familyCount: 1, requestCount: 0,
          } : null,
        });
      }
      case "/api/prayer-tracker/requests": return Response.json([{ id: "request", requestText: "Pray", status: "ACTIVE" }]);
      case "/api/prayer-tracker/families": return Response.json([family]);
      case "/api/prayer-tracker/overview": return Response.json({ hasHousehold: true, stats: null });
      default: throw new Error(`Unexpected request: ${path}`);
    }
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchFixture);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  const selection = () => container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><PrayerTrackerPage /></QueryClientProvider>));
    expect(fetchFixture).toHaveBeenCalledWith("/api/prayer-tracker/sync", expect.any(Object));
    expect(container.textContent).toContain("Couldn’t load your household");
    expect(container.textContent).not.toContain("No Household Found");
    unavailable = null;
    await act(async () => window.dispatchEvent(new Event("focus")));
    const prepare = [...container.querySelectorAll("button")].find(button => button.textContent === "Prepare Tonight's Rotation");
    await act(async () => prepare!.click());
    expect(selection()?.checked).toBe(true);
    await act(async () => selection()!.click());
    expect(selection()?.checked).toBe(false);

    name = "Hélène";
    unavailable = "/api/prayer-tracker/spaces";
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(selection()?.checked).toBe(false);
    expect(container.querySelector('[role="combobox"]')?.textContent).toContain("Helene");
    // Each partial failure must keep the same version eligible for another poll.
    for (const path of ["/api/prayer-tracker/families", "/api/prayer-tracker/requests"]) {
      unavailable = path;
      const previousCalls = fetchFixture.mock.calls.filter(([url]) => url === path).length;
      await act(async () => window.dispatchEvent(new Event("focus")));
      expect(fetchFixture.mock.calls.filter(([url]) => url === path)).toHaveLength(previousCalls + 1);
    }
    unavailable = null;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(selection()?.checked).toBe(false);
    expect(container.textContent).toContain("by Hélène");
    expect(container.querySelector('[role="combobox"]')?.textContent).toContain("Hélène");
    const discard = [...container.querySelectorAll("button")].find(button => button.textContent === "Discard session");
    await act(async () => discard!.click());
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    selected = true;
    version = "partner edit";
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(selection()?.checked).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(fetchFixture.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    const profile = ["profile-overview", "viewer"];
    client.setQueryData(profile, { profile: { answeredPersonalCount: 1 } });
    active = false;
    version = "confirmed";
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(client.getQueryState(profile)?.isInvalidated).toBe(true);
    expect(selection()).toBeNull();
    expect(container.textContent).toContain("Prayer recorded by Hélène");
    expect(container.textContent).not.toContain("Family Intercession");

    const restart = [...container.querySelectorAll("button")].find(button => button.textContent === "Start another session");
    await act(async () => restart!.click());
    expect(container.textContent).toContain("Family Intercession");
    expect(container.textContent).toContain("Previous session");
    expect(container.textContent).toContain("Prayer recorded by Hélène");
    expect(container.textContent).toContain("1 family · 0 requests");

    const showTab = async (tab: string) => {
      window.history.replaceState(null, "", `?tab=${tab}`);
      await act(async () => root.render(<QueryClientProvider client={client}><PrayerTrackerPage /></QueryClientProvider>));
    };
    await showTab("families");
    expect(container.querySelector('input[type="search"]')).toBeTruthy();
    expect(container.textContent).not.toContain("Family Intercession");
    selected = false;
    version = "partner edit while browsing families";
    await act(async () => window.dispatchEvent(new Event("focus")));
    await showTab("overview");
    expect(selection()?.checked).toBe(false);
    expect(container.textContent).toContain("Family Intercession");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    Reflect.deleteProperty(document, "visibilityState");
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  }
});

function button(text: string, within: ParentNode = document) {
  return [...within.querySelectorAll("button")].find(item => item.textContent === text)!;
}

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function escapeDialog() {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
}

async function withTracker(
  fetchFixture: (path: string, init?: RequestInit) => Promise<Response>,
  check: (showTab: (tab: string) => Promise<void>) => Promise<void>,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", fetchFixture);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  const showTab = async (tab: string) => {
    window.history.replaceState(null, "", `?tab=${tab}`);
    await act(async () => root.render(<QueryClientProvider client={client}><PrayerTrackerPage /></QueryClientProvider>));
  };
  try {
    await showTab("families");
    await check(showTab);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
    Reflect.deleteProperty(document, "visibilityState");
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  }
}

it.each(["join", "create"])("offers household %s directly and only retries the read after a successful write", async action => {
  let name = "";
  let unavailable = true;
  const posts: object[] = [];
  await withTracker(async (path, init) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push(body);
      if (path.endsWith("/accept-invite") && body.shareCode !== "ABC-xyz*") {
        return Response.json({ error: "Invalid share code" }, { status: 404 });
      }
      name = body.spaceName || "Shared Home";
      return Response.json({});
    }
    if (path.endsWith("/spaces")) {
      if (name && unavailable) return new Response(null, { status: 503 });
      return Response.json({ space: name ? { id: "home", spaceName: name, members: [{ displayName: "Sam" }] } : null });
    }
    if (path.endsWith("/sync") || path.endsWith("/session")) return Response.json({ spaceId: name ? "home" : null });
    return Response.json([]);
  }, async () => {
    expect(document.querySelector("h2")?.textContent).toBe("Have a household invitation?");
    const [code, household] = document.querySelectorAll("input");
    expect(code.labels?.[0].textContent).toBe("Invitation code");
    if (action === "join") {
      await typeInto(code, "wrong");
      code.focus();
      await act(async () => code.form!.requestSubmit());
      const error = document.querySelector('[role="alert"]')!;
      expect(error.textContent).toContain("invitation code");
      expect(document.activeElement).toBe(code);
      expect(code.getAttribute("aria-describedby")).toBe(error.id);
      expect(code.getAttribute("aria-invalid")).toBe("true");
      expect(code.value).toBe("wrong");
      await typeInto(code, " ABC-xyz* ");
      expect(code.hasAttribute("aria-describedby")).toBe(false);
      await act(async () => button("Join with a code").click());
    } else {
      await typeInto(household, " Shared Home ");
      await act(async () => button("Create a household").click());
    }
    expect(document.querySelectorAll("form")).toHaveLength(0);
    unavailable = false;
    await act(async () => button("Reload household").click());
    expect(document.querySelector("h1")?.textContent).toBe("Shared Home");
    expect(document.body.textContent).toContain("Prayer partners: Sam");
    expect(posts).toEqual(action === "join" ? [{ shareCode: "wrong" }, { shareCode: "ABC-xyz*" }] : [{ spaceName: "Shared Home" }]);
  });
});

function familyFixture() {
  const data = {
    families: [
      { id: "one", familyName: "Reed", children: [], categoryTag: "" },
      { id: "two", familyName: "Reeds", children: [], categoryTag: "" },
    ],
    version: 1,
    rejectPost: false,
    failRefresh: false,
    posts: [] as object[],
  };
  const saved: object[] = [];
  async function fetchFixture(path: string, init?: RequestInit) {
    if (path.endsWith("/sync") || path.endsWith("/session")) return Response.json({ spaceId: "home", version: String(data.version) });
    if (path.endsWith("/spaces")) return Response.json({ space: { id: "home", spaceName: "Home", members: [] } });
    if (path.endsWith("/families")) return Response.json(data.families);
    if (path.endsWith("/requests")) {
      if (init?.method !== "POST") return data.failRefresh ? new Response(null, { status: 503 }) : Response.json(saved);
      const body = JSON.parse(String(init.body));
      data.posts.push(body);
      if (data.rejectPost) return Response.json({ error: "Please try again." }, { status: 503 });
      const familyId = body.linkedToFamily === "household" ? null : body.linkedToFamily;
      const result = { id: "saved", requestText: body.requestText, notes: body.notes, familyId, status: "ACTIVE" };
      saved.push(result);
      return Response.json(result);
    }
    throw new Error(`Unexpected request: ${path}`);
  }
  return { data, fetchFixture };
}

const requestInput = () => document.querySelector<HTMLInputElement>('input[aria-label="Request"]')!;
const addForReeds = () => document.querySelector<HTMLButtonElement>('[aria-label="Add a request for Reeds"]')!;

it("keeps a general draft separate, resets on cancel and shows a confirmed request even if the refresh fails", async () => {
  const { data, fetchFixture } = familyFixture();
  await withTracker(fetchFixture, async showTab => {
    await showTab("requests");
    await typeInto(document.querySelector<HTMLInputElement>('input[placeholder="Request"]')!, "General draft");
    await showTab("families");
    const add = addForReeds();
    await act(async () => add.click());
    expect(document.querySelector("[data-request-sheet] h2")?.textContent).toBe("New request for Reeds");
    expect(button("Reeds", document.querySelector("[data-request-sheet]")!).getAttribute("aria-label")).toBe("Link to family: Reeds");
    await typeInto(requestInput(), "Not yet");
    await act(async () => button("Cancel").click());
    await vi.waitFor(() => expect(document.activeElement).toBe(add));
    expect(data.posts).toHaveLength(0);
    await act(async () => add.click());
    expect(requestInput().value).toBe("");
    await typeInto(requestInput(), "  Work  ");
    await typeInto(document.querySelector("textarea")!, " Interview ");
    data.rejectPost = true;
    await act(async () => button("Add Request").click());
    expect(requestInput().value).toBe("  Work  ");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("Please try again.");
    data.rejectPost = false;
    data.failRefresh = true;
    await act(async () => button("Add Request").click());
    expect(data.posts[1]).toEqual({ requestText: "Work", notes: "Interview", linkedToFamily: "two" });
    expect(document.querySelector("[data-family-heading]")?.textContent).toBe("Reeds");
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Work"));
    await escapeDialog();
    await showTab("requests");
    expect(document.querySelector<HTMLInputElement>('input[placeholder="Request"]')!.value).toBe("General draft");
    expect(button("Our Family").getAttribute("aria-label")).toBe("Link to family: Our Family");
  });
});

it.each(["one", "household"])("keeps the draft on archive or deletion until the user selects %s", async destination => {
  const { data, fetchFixture } = familyFixture();
  await withTracker(fetchFixture, async () => {
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    await typeInto(search, "Reeds");
    await act(async () => button("Reeds").click());
    await act(async () => button("Add a request", document.querySelector('[role="dialog"]')!).click());
    await typeInto(requestInput(), "Move");
    data.families[1].categoryTag = "Archived";
    data.version++;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(button("Add Request").disabled).toBe(true);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("no longer available");
    data.families.pop();
    data.version++;
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(button("Add Request").disabled).toBe(true);
    expect(data.posts).toHaveLength(0);
    expect(requestInput().value).toBe("Move");
    await act(async () => button("Linked family").click());
    const name = destination === "one" ? "Reed" : "Our Family";
    await act(async () => button(name).click());
    expect(document.querySelector("[data-request-sheet] h2")?.textContent).toBe(`New request for ${name}`);
    await act(async () => button("Add Request").click());
    expect(data.posts).toEqual([{ requestText: "Move", linkedToFamily: destination }]);
    if (destination === "one") {
      expect(document.querySelector("[data-family-heading]")?.textContent).toBe(name);
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Move");
      await escapeDialog();
      await vi.waitFor(() => expect(document.activeElement).toBe(search));
    } else {
      expect(window.location.search).toBe("?tab=requests");
      expect(document.body.textContent).toContain("Move");
    }
  });
});

it.each(["delete", "answer from edit", "answer from details"])("isolates a pending %s from the next draft", async action => {
  const { fetchFixture } = familyFixture();
  const pending = Promise.withResolvers<Response>();
  const changes: string[] = [];
  await withTracker(async (path, init) => {
    if (path.endsWith("/requests")) return Response.json([{ id: "old", familyId: "two", requestText: "Travel" }]);
    if (!path.endsWith("/requests/old")) return fetchFixture(path, init);
    changes.push(init!.method!);
    return pending.promise;
  }, async () => {
    await act(async () => button("Reeds").click());
    const details = document.querySelector('[role="dialog"]')!;
    const edit = button("Edit", details);
    if (action === "answer from details") {
      await act(async () => button("Mark Answered", details).click());
    } else {
      await act(async () => edit.click());
      const sheet = document.querySelector("[data-request-sheet]")!;
      await act(async () => button(action === "delete" ? "Delete" : "Mark Answered", sheet).click());
      if (action === "delete") await act(async () => button("Delete request").click());
      await escapeDialog();
      await vi.waitFor(() => expect(document.activeElement).toBe(edit));
    }
    expect(changes).toEqual([action === "delete" ? "DELETE" : "PATCH"]);
    await act(async () => button("Add a request", details).click());
    await typeInto(requestInput(), "Keep me");
    await act(async () => {
      pending.resolve(action === "delete" ? Response.json({}) : Response.json({ error: "Failed." }, { status: 503 }));
    });
    expect(requestInput()?.value).toBe("Keep me");
    expect(document.querySelector("[data-request-sheet] [role=alert]")).toBeNull();
  });
});

it.each(["Delete", "Save changes"])("prevents competing edits during %s and retries after failure", async action => {
  const { fetchFixture } = familyFixture();
  const pending = Promise.withResolvers<Response>();
  const changes: string[] = [];
  await withTracker(async (path, init) => {
    if (path.endsWith("/requests")) {
      return Response.json([{ id: "old", familyId: "two", requestText: "Travel", status: "ANSWERED" }]);
    }
    if (!path.endsWith("/requests/old")) return fetchFixture(path, init);
    changes.push(init!.method!);
    return pending.promise;
  }, async () => {
    await act(async () => button("Reeds").click());
    await act(async () => button("Edit", document.querySelector('[role="dialog"]')!).click());
    await typeInto(requestInput(), "Modified");
    const sheet = document.querySelector("[data-request-sheet]")!;
    expect(button("Reopen request", sheet)).toBeUndefined();
    const controls = ["Delete", "Save changes"].map(label => button(label, sheet));
    await act(async () => button(action, sheet).click());
    if (action === "Delete") await act(async () => button("Delete request").click());
    for (const control of controls) {
      expect(control.disabled).toBe(true);
      await act(async () => control.click());
    }
    expect(changes).toEqual([action === "Delete" ? "DELETE" : "PATCH"]);
    await act(async () => pending.resolve(Response.json({ error: "Try again." }, { status: 503 })));
    expect(sheet.querySelector("[role=alert]")?.textContent).toBe("Try again.");
    expect(requestInput().value).toBe("Modified");
    for (const control of controls) expect(control.disabled).toBe(false);
  });
});

function requestRevision(sequence: number) {
  return new Date(Date.UTC(2026, 11, 16, 12, 0, 0, sequence)).toISOString();
}

function requestFixture() {
  const { data, fetchFixture } = familyFixture();
  const item = { id: "move", requestText: "Rivera move", familyId: "two", status: "ACTIVE", dateUpdated: requestRevision(1), reopenId: null as string | null };
  const update = (status: string, reopenId: string | null = null) => {
    data.version++;
    Object.assign(item, { status, dateUpdated: requestRevision(data.version), reopenId });
  };
  const partner = async (status: string) => {
    update(status);
    await act(async () => window.dispatchEvent(new Event("focus")));
  };
  const other = Array.from({ length: 10 }, (_, index) => ({
    id: String(index), requestText: `Earlier answer ${index}`, status: "ANSWERED",
  }));
  const fetchList = async (path: string, init?: RequestInit) =>
    path.endsWith("/requests") ? Response.json([...other, item]) : fetchFixture(path, init);
  return { item, update, partner, fetchList };
}

it("announces moves out of each filter, links to the right page and leaves unrelated focus alone", async () => {
  const { partner, fetchList } = requestFixture();
  await withTracker(fetchList, async showTab => {
    await showTab("requests");
    const draft = document.querySelector<HTMLInputElement>('input[placeholder="Request"]')!;
    await typeInto(draft, "Keep writing");
    button("Mark Answered").focus();
    await partner("ANSWERED");
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Rivera move was marked answered.");
    expect(document.activeElement?.textContent).toContain("Rivera move was marked answered.");
    await act(async () => button("View answered stories").click());
    expect(document.body.textContent).toContain("11-11 of 11 in Answered stories");
    expect(document.activeElement?.textContent).toBe("Rivera move");
    // Older answers can lack a timestamp. The card still needs a visible status.
    expect(document.activeElement?.closest("[data-request-id]")?.textContent).toContain("Answered");
    expect(button("Reopen request")).toBeDefined();

    draft.focus();
    await partner("ACTIVE");
    expect(document.activeElement).toBe(draft);
    expect(document.body.textContent).toContain("Rivera move was reopened.");
    await partner("ANSWERED");
    expect(button("View active requests")).toBeUndefined();
    await partner("ACTIVE");
    await act(async () => button("View active requests").click());
    expect(document.activeElement?.textContent).toBe("Rivera move");
    expect(draft.value).toBe("Keep writing");
  });
});

it.each([false, true])("offers Undo for a confirmed Reopen, including interrupted responses (%s)", async interrupted => {
  const { item, update, partner, fetchList } = requestFixture();
  const pending = Promise.withResolvers<void>();
  const actions: Record<string, string>[] = [];
  await withTracker(async (path, init) => {
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    const body = JSON.parse(String(init!.body));
    actions.push(body);
    await pending.promise;
    update(body.undoReopenId ? "ANSWERED" : "ACTIVE", body.reopenId ?? body.undoReopenId);
    return interrupted ? new Response(null, { status: 503 }) : Response.json(item);
  }, async showTab => {
    await showTab("requests");
    await partner("ANSWERED");
    await act(async () => button("View answered stories").click());
    const reopen = button("Reopen request");
    reopen.focus();
    await act(async () => { reopen.click(); reopen.click(); });
    expect(actions).toEqual([{ expectedUpdatedAt: requestRevision(2), isHouseholdRequest: false, reopenId: expect.any(String) }]);
    await act(async () => pending.resolve());
    expect(document.activeElement?.textContent).toContain("Rivera move is active again.");
    expect(button("Undo")).toBeDefined();
    await showTab("families");
    await showTab("requests");
    const undo = button("Undo");
    undo.focus();
    await act(async () => { undo.click(); undo.click(); });
    expect(actions[1]).toEqual({ expectedUpdatedAt: requestRevision(3), isHouseholdRequest: false, undoReopenId: actions[0].reopenId });
    expect(actions).toHaveLength(2);
    expect(document.activeElement?.textContent).toContain("Rivera move is back in Answered stories.");
    expect(button("Undo")).toBeUndefined();
    expect(item.status).toBe("ANSWERED");
  });
});

it.each(["Try later.", null])("retries a failed Reopen with the same key and retires Undo on a partner change (server message %s)", async error => {
  const { item, update, partner, fetchList } = requestFixture();
  const actions: Record<string, string>[] = [];
  await withTracker(async (path, init) => {
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    const body = JSON.parse(String(init!.body));
    actions.push(body);
    if (actions.length === 1) return error ? Response.json({ error }, { status: 503 }) : new Response(null, { status: 503 });
    update("ACTIVE", body.reopenId);
    return Response.json(item);
  }, async showTab => {
    await showTab("requests");
    await partner("ANSWERED");
    await act(async () => button("View answered stories").click());
    await act(async () => button("Reopen request").click());
    expect(document.body.textContent).toContain(error ?? "Couldn’t confirm the change. Check the latest status before trying again.");
    await act(async () => button("Reopen request").click());
    expect(actions[1]).toEqual(actions[0]);
    button("Undo").focus();
    await partner("ANSWERED");
    expect(button("Undo")).toBeUndefined();
    expect(document.activeElement?.textContent).toContain("Rivera move was marked answered.");
    expect(actions).toHaveLength(2);
  });
});

it("keeps a draft when an interrupted Mark Answered in Edit is confirmed through sync", async () => {
  const { update, fetchList } = requestFixture();
  const changes: object[] = [];
  await withTracker(async (path, init) => {
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    changes.push(JSON.parse(String(init!.body)));
    update("ANSWERED");
    return Response.json({ error: "Connection lost" }, { status: 503 });
  }, async showTab => {
    await showTab("requests");
    await act(async () => button("Edit").click());
    const sheet = document.querySelector("[data-request-sheet]")!;
    await typeInto(requestInput(), "Keep my changes");
    expect(sheet.textContent).toContain("Mark Answered saves immediately.");
    await act(async () => button("Mark Answered", sheet).click());
    expect(changes).toEqual([{ isHouseholdRequest: false, markAnswered: true, expectedUpdatedAt: requestRevision(1) }]);
    expect(sheet.textContent).toContain("Status: Answered");
    expect(sheet.querySelector('[role="alert"]')).toBeNull();
    expect(requestInput().value).toBe("Keep my changes");
    await act(async () => button("Cancel", sheet).click());
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Rivera move was marked answered."));
  });
});

it("keeps a confirmed Reopen if refresh fails, then protects a newer partner edit during Undo", async () => {
  const { item, update, partner, fetchList } = requestFixture();
  let unavailable = false;
  const actions: Record<string, string>[] = [];
  await withTracker(async (path, init) => {
    if (path.endsWith("/requests") && unavailable) return new Response(null, { status: 503 });
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    const body = JSON.parse(String(init!.body));
    actions.push(body);
    if (body.undoReopenId) {
      unavailable = false;
      update("ACTIVE");
      item.requestText = "Rivera move postponed";
      return Response.json({ error: "This request changed. Check the latest details before trying again." }, { status: 409 });
    }
    unavailable = true;
    update("ACTIVE", body.reopenId);
    return Response.json(item);
  }, async showTab => {
    await showTab("requests");
    await partner("ANSWERED");
    await act(async () => button("View answered stories").click());
    await act(async () => button("Reopen request").click());
    expect(document.body.textContent).toContain("Rivera move is active again.");
    await act(async () => button("Undo").click());
    expect(document.body.textContent).toContain("Rivera move postponed is active. Review the latest changes.");
    expect(button("Undo")).toBeUndefined();
    await act(async () => button("View active requests").click());
    expect(document.activeElement?.textContent).toBe("Rivera move postponed");
    expect(actions).toHaveLength(2);
  });
});

it("unlocks a synced Undo after a stalled Reopen times out, even if its follow-up read hangs", async () => {
  const { update, partner, fetchList } = requestFixture();
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  let stalled = false;
  try {
    await withTracker(async (path, init) => {
      if (stalled && path.endsWith("/requests")) return new Promise<Response>(() => {});
      if (!path.endsWith("/requests/move")) return fetchList(path, init);
      update("ACTIVE", JSON.parse(String(init!.body)).reopenId);
      return new Promise<Response>(resolve => {
        init!.signal?.addEventListener("abort", () => resolve(new Response(null, { status: 503 })));
      });
    }, async showTab => {
      await showTab("requests");
      await partner("ANSWERED");
      await act(async () => button("View answered stories").click());
      await act(async () => button("Reopen request").click());
      expect(timeout).toHaveBeenCalledWith(15_000);
      await act(async () => window.dispatchEvent(new Event("focus")));
      expect(button("Undo").disabled).toBe(true);
      stalled = true;
      await act(async () => controller.abort());
      expect(button("Undo").disabled).toBe(false);
      expect(document.body.textContent).toContain("Rivera move is active again.");
    });
  } finally {
    timeout.mockRestore();
  }
});

it("explains a partner's conflicting note edit in family details and the request list", async () => {
  const { item, update, fetchList } = requestFixture();
  const changes: object[] = [];
  const pending = Promise.withResolvers<void>();
  await withTracker(async (path, init) => {
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    changes.push(JSON.parse(String(init!.body)));
    await pending.promise;
    update("ACTIVE");
    Object.assign(item, { notes: "Partner's edit" });
    return Response.json({ error: "This request changed. Check the latest details before trying again." }, { status: 409 });
  }, async showTab => {
    await act(async () => button("Reeds").click());
    const dialog = document.querySelector('[role="dialog"]')!;
    const answer = button("Mark Answered", dialog);
    answer.focus();
    await act(async () => answer.click());
    expect(answer.textContent).toBe("Saving...");
    expect(answer.getAttribute("aria-disabled")).toBe("true");
    expect(answer.disabled).toBe(false);
    expect(document.activeElement).toBe(answer);
    await act(async () => answer.click());
    await act(async () => pending.resolve());
    expect(document.activeElement).toBe(answer);
    expect(answer.getAttribute("aria-disabled")).toBe("false");
    expect(answer.textContent).toBe("Mark Answered");
    expect(changes).toEqual([{ isHouseholdRequest: false, markAnswered: true, expectedUpdatedAt: requestRevision(1) }]);
    expect(dialog.textContent).toContain("Partner's edit");
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("This request changed. Check the latest details before trying again.");
    await escapeDialog();
    await showTab("requests");
    expect(document.body.textContent).toContain("Rivera move is active. Review the latest changes.");
    expect(document.body.textContent).not.toContain("was reopened");
  });
});

it("reviews a refreshed answer revision without replacing the draft's comparison fields", async () => {
  const { item, update, partner, fetchList } = requestFixture();
  const changes: object[] = [];
  await withTracker(async (path, init) => {
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    const body = JSON.parse(String(init!.body));
    changes.push(body);
    if (changes.length === 1) {
      update("ACTIVE");
      Object.assign(item, { requestText: "Rivera relocation", familyName: "Reeds", notes: "Partner's notes", lastPrayedAt: "2026-12-03T12:30:00Z" });
      return Response.json({ error: "This request changed." }, { status: 409 });
    }
    if (body.markAnswered) update("ANSWERED");
    return Response.json(item);
  }, async showTab => {
    await showTab("requests");
    button("Edit").focus();
    await act(async () => button("Edit").click());
    const sheet = document.querySelector("[data-request-sheet]")!;
    await typeInto(requestInput(), "My own wording");
    button("Mark Answered", sheet).focus();
    await act(async () => button("Mark Answered", sheet).click());
    expect(sheet.querySelector('[role="alert"]')?.textContent).toBe("This request changed.");
    const review = () => sheet.querySelector("details")!;
    expect(review()?.querySelector("summary")?.textContent).toBe("Review latest request");
    expect(document.activeElement).toBe(review().querySelector("summary"));
    await act(async () => review().querySelector("summary")!.click());
    expect(review().open).toBe(true);
    expect(review().textContent).toContain("Rivera relocation");
    expect(review().textContent).toContain("Partner's notes");
    expect(review().textContent).toContain("Reeds");
    expect(review().textContent).toContain("2026");
    expect(requestInput().value).toBe("My own wording");

    // A second change while reading requires review of that revision, too.
    button("Mark latest as answered", review()).focus();
    Object.assign(item, { notes: "Updated again" });
    await partner("ACTIVE");
    expect(review().open).toBe(false);
    expect(document.activeElement).toBe(review().querySelector("summary"));
    expect(review().textContent).toContain("Updated again");
    await act(async () => review().querySelector("summary")!.click());
    const retry = button("Mark latest as answered", review());
    retry.focus();
    await act(async () => { retry.click(); retry.click(); });
    expect(document.activeElement).toBe(sheet.querySelector('[role="status"]'));
    expect(sheet.textContent).toContain("Status: Answered");
    expect(sheet.querySelector('[role="alert"]')).toBeNull();
    expect(requestInput().value).toBe("My own wording");
    await act(async () => button("Save changes", sheet).click());
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("request-notice-move"));
    expect(changes).toEqual([
      { isHouseholdRequest: false, markAnswered: true, expectedUpdatedAt: requestRevision(1) },
      { isHouseholdRequest: false, markAnswered: true, expectedUpdatedAt: requestRevision(3) },
      { isHouseholdRequest: false, linkedToFamily: "two", originalLinkedToFamily: "two", requestText: "My own wording" },
    ]);
  });
});

it.each(["draft", "save"])("keeps the draft and handles focus on %s when a request moves away", async target => {
  const { item, partner, fetchList } = requestFixture();
  await withTracker(fetchList, async showTab => {
    await showTab("requests");
    await act(async () => button("Edit").click());
    const sheet = document.querySelector("[data-request-sheet]")!;
    await typeInto(requestInput(), "Keep this draft");
    const save = button("Save changes", sheet);
    (target === "draft" ? requestInput() : save).focus();
    item.id = "moved";
    await partner("ACTIVE");
    expect(requestInput().value).toBe("Keep this draft");
    const alert = sheet.querySelector('[role="alert"]');
    expect(document.activeElement).toBe(target === "draft" ? requestInput() : alert);
    expect(alert?.textContent).toContain("moved or was removed");
    expect(button("Mark Answered", sheet)).toBeUndefined();
    expect(button("Mark latest as answered", sheet)).toBeUndefined();
    expect(button("Save changes", sheet).disabled).toBe(true);
  });
});

it.each([true, false])("pairs an answer replay with its saved details when refresh fails (household %s)", async household => {
  const { item, fetchList } = requestFixture();
  Object.assign(item, {
    familyId: household ? null : "two", familyName: household ? null : "Reeds", notes: "Earlier notes",
    linkedJournalEntryId: "entry", linkedEntryType: "PERSONAL",
  });
  const actions: object[] = [];
  await withTracker(async (path, init) => {
    if (path.endsWith("/requests") && actions.length) return new Response(null, { status: 503 });
    if (!path.endsWith("/requests/move")) return fetchList(path, init);
    actions.push(JSON.parse(String(init!.body)));
    return Response.json({
      id: item.id, ...(household ? { spaceId: "home" } : { familyId: "two" }),
      requestText: "Rivera relocation", notes: household ? null : "New notes",
      status: "ANSWERED", dateUpdated: requestRevision(2), answeredAt: "2026-12-12T12:30:00Z",
    });
  }, async showTab => {
    await showTab("requests");
    await act(async () => button("Mark Answered").click());
    expect(document.body.textContent).toContain("Rivera relocation was marked answered.");
    await act(async () => button("View answered stories").click());
    const card = document.activeElement!.closest("[data-request-id]")!;
    expect(card.textContent).toContain("Rivera relocation");
    expect(card.textContent).not.toContain("Earlier notes");
    if (!household) expect(card.textContent).toContain("New notes");
    expect(card.textContent).toContain(household ? "Our Family" : "Reeds");
    expect(card.querySelector('a[href="/journal"]')?.textContent).toBe("From Journal");
    expect(actions).toEqual([{ markAnswered: true, expectedUpdatedAt: requestRevision(1), isHouseholdRequest: household }]);
  });
});

it.each(["poll", "reply"])("keeps the newer %s when an answer races a poll and the follow-up read fails", async newest => {
  const { item, update, partner, fetchList } = requestFixture();
  const pending = Promise.withResolvers<Response>();
  let unavailable = false;
  await withTracker(async (path, init) => {
    if (path.endsWith("/requests/move")) return pending.promise;
    if (path.endsWith("/requests") && unavailable) return new Response(null, { status: 503 });
    return fetchList(path, init);
  }, async showTab => {
    await showTab("requests");
    await act(async () => button("Mark Answered").click());
    // The poll sees either an edit before the answer or a later reopen.
    if (newest === "poll") update("ANSWERED");
    Object.assign(item, { requestText: "Poll title", notes: "Poll notes" });
    await partner("ACTIVE");
    expect(document.body.textContent).toContain("Poll notes");
    unavailable = true;
    await act(async () => pending.resolve(Response.json({
      id: item.id, status: "ANSWERED", dateUpdated: requestRevision(newest === "poll" ? 2 : 3),
      requestText: "Reply title", notes: null,
    })));
    if (newest === "poll") {
      expect(document.body.textContent).toContain("Poll title");
      expect(document.body.textContent).toContain("Poll notes");
      expect(document.body.textContent).not.toContain("Reply title");
      expect(button("Mark Answered")).toBeDefined();
    } else {
      expect(document.body.textContent).toContain("Reply title was marked answered.");
      expect(button("Mark Answered")).toBeUndefined();
      await act(async () => button("View answered stories").click());
      expect(document.activeElement?.textContent).toBe("Reply title");
      expect(document.body.textContent).not.toContain("Poll notes");
    }
  });
});
