// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { journalResponses } from "@/tests/fixtures/journal-responses";
import { SuggestedRequestsPanel } from "./SuggestedRequestsPanel";

vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));

it("allows sharing again after deletion while open or during a trip to the tracker", async () => {
  const call2 = journalResponses.suggestedPrayerRequests;
  const prayer = call2.suggestedPrayerRequests[0];
  const request = {
    id: "request", linkedJournalEntryId: "entry", requestText: prayer.title,
    notes: prayer.notes, linkedScripture: prayer.linkedScripture,
  };
  let saved = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      saved = true;
      return Response.json(request);
    }
    return Response.json(saved ? [request] : []);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false } } });
  const node = document.createElement("div");
  const root = createRoot(node);
  const render = (open: boolean) => act(async () => root.render(
    <QueryClientProvider client={client}>
      {open && <SuggestedRequestsPanel call2={call2} hasHousehold entryId="entry" />}
    </QueryClientProvider>
  ));
  const button = () => node.querySelector("button")!;
  const check = async (added: boolean) => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(button().textContent).toBe(added ? "Added" : "Add to household");
    expect(button().disabled).toBe(added);
  };
  try {
    await render(true);
    await check(false);
    await act(async () => button().click());
    await check(true);
    saved = false;
    await act(async () => { await client.invalidateQueries({ queryKey: ["prayer-requests"] }); });
    await check(false);
    await act(async () => button().click());
    await check(true);
    await render(false);
    saved = false;
    await render(true);
    await check(false);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
