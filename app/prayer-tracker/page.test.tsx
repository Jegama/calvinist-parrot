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
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(window.location.search) }));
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
