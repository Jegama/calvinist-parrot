// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnnualPlanSection } from "./AnnualPlanSection";
import { MonthlyVisionSection } from "./MonthlyVisionSection";
import { MonthlyReviewSection } from "./MonthlyReviewSection";
import KidsDiscipleshipPage from "../page";
import { clearJournalDrafts, journalSelectionKey } from "@/lib/journal-draft";

vi.mock("./LogsSection", () => ({ LogsSection: () => null }));
vi.mock("@/hooks/use-chat-list", () => ({ useChatSession: () => ({ suspended: false }) }));
vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { $id: "parent" }, draftGeneration: null, refresh: async () => true }),
}));

const child = { userId: "parent", memberId: "sam", childName: "Sam" };
const annualKey = ["kids-discipleship", "annual-plan", child.memberId];
const monthlyKey = ["kids-discipleship", "monthly-vision", child.memberId];
const savedPlan = {
  id: "plan-1", memberId: child.memberId, year: 2026, updatedAt: "2026-11-02T00:00:00.000Z",
  characterGoal: "Patience", competencyGoal: "Carpentry", competencyType: "PROFESSIONAL",
};
const savedVision = {
  id: "vision-1", yearMonth: "2026-12", updatedAt: "2026-12-02T00:00:00.000Z",
  reviewNotes: "Separate review",
};

let client: QueryClient;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn());
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(annualKey, { children: [{ memberId: child.memberId, plans: [savedPlan] }] });
  client.setQueryData(monthlyKey, { currentYearMonth: "2026-12", visions: [savedVision] });
});

afterEach(async () => {
  await act(async () => root.unmount());
  onlineManager.setOnline(true);
  host.remove();
  client.clear();
  window.sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(section: ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={client}>{section}</QueryClientProvider>));
}

function button(label: string) {
  return Array.from(host.querySelectorAll("button")).find(item => item.textContent?.trim() === label)!;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

// Let React commit queued query notifications before checking the actual UI.
async function waitForUI(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => new Promise<void>(resolve => notifyManager.schedule(resolve)));
    check();
  }, { interval: 10, timeout: 3000 });
}

function field(id: string) {
  return host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
}

async function fill(values: Record<string, string>) {
  for (const [id, value] of Object.entries(values)) {
    await typeText(field(id), value);
  }
}

async function typeText(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("recovers each annual field only for its author, child and year, without publishing", async () => {
  const goals = {
    characterGoal: "Patience at home", characterScripture: "James 1:19", characterAction: "Listen",
    competencyGoal: "Making a table", competencyScripture: "Colossians 3:23", competencyAction: "Practice",
    blessingsPlan: "Celebrate progress together. ".repeat(60), consequencesPlan: "Pause and discuss",
    themeVerse: "Psalm 127:3",
  };
  await render(<AnnualPlanSection {...child} />);
  await click("Edit");
  await fill(goals);
  await render(null);

  client.setQueryData(["kids-discipleship", "annual-plan", "lee"], { children: [{ memberId: "lee", plans: [] }] });
  await render(<AnnualPlanSection {...child} memberId="lee" childName="Lee" />);
  expect(button("Resume draft")).toBeUndefined();
  await render(null);
  await render(<AnnualPlanSection {...child} userId="partner" />);
  expect(button("Resume draft")).toBeUndefined();
  await render(null);
  vi.setSystemTime(new Date(2027, 0, 1));
  await render(<AnnualPlanSection {...child} />);
  expect(button("Resume draft")).toBeUndefined();
  await render(null);

  vi.setSystemTime(new Date(2026, 11, 15));
  await render(<AnnualPlanSection {...child} />);
  expect(host.textContent).toContain("Resume Sam’s 2026 plan?");
  expect(field("characterGoal")).toBeNull();
  await click("Resume draft");
  for (const [id, text] of Object.entries(goals)) expect(field(id).value).toBe(text);
  expect(host.querySelector('[role="combobox"]')?.textContent).toContain("Professional");
  expect(fetch).not.toHaveBeenCalled();
});

it("restores the right month and patches the notes-only row without resubmitting its review", async () => {
  const fields = {
    memoryVerse: "Psalm 127:3", characterFocus: "Patience", competencyFocus: "Making a table",
    emphasize: "Working together", watchFor: "Rushing", encourage: "Celebrate", correct: "Take a break",
  };
  const vision = <MonthlyVisionSection {...child} />;
  await render(vision);
  await click("Set Vision");
  await fill(fields);
  await render(null);
  client.setQueryData(monthlyKey, { currentYearMonth: "2027-01", visions: [savedVision] });
  await render(vision);
  expect(button("Resume draft")).toBeUndefined();
  await render(null);
  client.setQueryData(monthlyKey, { currentYearMonth: "2026-12", visions: [savedVision] });
  await render(vision);
  expect(host.textContent).toContain("Sam’s December 2026");
  await click("Resume draft");
  for (const [id, text] of Object.entries(fields)) expect(field(id).value).toBe(text);
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ vision: { ...savedVision, ...fields } }))
    .mockResolvedValueOnce(Response.json({ currentYearMonth: "2026-12", visions: [{ ...savedVision, ...fields }] }));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(field("memoryVerse")).toBeNull());
  const [url, request] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("/api/kids-discipleship/monthly-vision");
  expect(request?.method).toBe("PATCH");
  expect(JSON.parse(request!.body as string)).toEqual({
    ...fields, visionId: savedVision.id, expectedUpdatedAt: savedVision.updatedAt,
  });
  await render(null);
  await render(vision);
  expect(button("Resume draft")).toBeUndefined();
});

it("offers read-only recovery for past plans and visions after the year changes", async () => {
  const both = <><AnnualPlanSection {...child} /><MonthlyVisionSection {...child} /></>;
  await render(both);
  await click("Edit");
  await fill({ characterGoal: "My private yearly draft" });
  await click("Set Vision");
  await fill({ encourage: "My private monthly draft" });
  await render(null);
  vi.setSystemTime(new Date(2027, 0, 2));
  client.setQueryData(monthlyKey, { currentYearMonth: "2027-01", visions: [savedVision] });
  await render(<AnnualPlanSection {...child} userId="partner" />);
  expect(host.textContent).not.toContain("2026 plan draft");
  await render(both);
  expect(host.textContent).toContain("Sam’s 2026 plan draft");
  expect(host.textContent).toContain("Sam’s December 2026 vision draft");
  const drafts = Array.from(host.querySelectorAll("textarea[readonly]"), field => (field as HTMLTextAreaElement).value);
  expect(drafts[0]).toContain("My private yearly draft");
  expect(drafts[1]).toContain("My private monthly draft");
  await click("Discard draft");
  const dialog = document.querySelector('[role="dialog"]')!;
  await act(async () => {
    Array.from(dialog.querySelectorAll("button")).find(item => item.textContent === "Discard draft")!.click();
  });
  expect(host.textContent).not.toContain("2026 plan draft");
  expect(host.textContent).toContain("December 2026 vision draft");
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps a recovered plan available to copy without writing over a partner’s revision", async () => {
  const plan = <AnnualPlanSection {...child} />;
  await render(plan);
  await click("Edit");
  await fill({ characterGoal: "My unfinished change" });
  await render(null);
  const revision = { ...savedPlan, characterGoal: "Partner's goal", updatedAt: "2026-12-10T15:00:00.000Z" };
  client.setQueryData(annualKey, { children: [{ memberId: child.memberId, plans: [revision] }] });
  await render(plan);
  expect(host.textContent).toContain(revision.characterGoal);
  await click("Resume draft");
  expect(field("characterGoal").value).toBe("My unfinished change");
  expect(button("Save 2026 plan for Sam").disabled).toBe(true);
  expect(host.textContent).toContain("changed");
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps a new vision private when the household creates one before the save arrives", async () => {
  client.setQueryData(monthlyKey, { currentYearMonth: "2026-12", visions: [] });
  await render(<MonthlyVisionSection {...child} />);
  await click("Set Vision");
  await fill({ encourage: "Keep private" });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({
      currentYearMonth: "2026-12", visions: [{ ...savedVision, encourage: "Newer vision" }],
    }));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(host.textContent).toContain("The saved vision changed"));
  const [url, request] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("/api/kids-discipleship/monthly-vision");
  expect(request?.method).toBe("POST");
  expect(JSON.parse(request!.body as string)).toEqual({
    memberId: child.memberId, yearMonth: "2026-12", draftId: expect.any(String), encourage: "Keep private",
  });
  expect(field("encourage").value).toBe("Keep private");
  expect(button("Save December 2026 vision for Sam").disabled).toBe(true);
  await click("Close");
  expect(host.textContent).toContain("Newer vision");
  expect(button("Resume draft")).toBeDefined();
});

it("allows an exact retry of a new plan after a lost response and reload", async () => {
  client.setQueryData(annualKey, { children: [{ memberId: child.memberId, plans: [] }] });
  const plan = <AnnualPlanSection {...child} />;
  await render(plan);
  await click("Create Plan");
  await fill({ characterGoal: "Kindness", competencyGoal: "Sharing" });
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Lost response"));
  await click("Save 2026 plan for Sam");
  await waitForUI(() => expect(host.textContent).toContain("Your draft is still here."));
  const request = vi.mocked(fetch).mock.calls[0][1]!;
  const { draftId, ...fields } = JSON.parse(String(request.body));
  const saved = { ...fields, id: draftId, competencyType: "PERSONAL", updatedAt: savedPlan.updatedAt };
  const data = { children: [{ memberId: child.memberId, plans: [saved] }] };
  await render(null);
  client.setQueryData(annualKey, data);
  await render(plan);
  await click("Resume draft");
  expect(button("Save 2026 plan for Sam").disabled).toBe(false);
  await fill({ characterGoal: "A different goal" });
  expect(button("Save 2026 plan for Sam").disabled).toBe(true);
  await fill({ characterGoal: "Kindness" });
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ plan: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save 2026 plan for Sam");
  await waitForUI(() => expect(field("characterGoal")).toBeNull());
  expect(vi.mocked(fetch).mock.calls[0][1]?.body).toBe(request.body);
  expect(field("characterGoal")).toBeNull();
  expect(button("Resume draft")).toBeUndefined();
  expect(sessionStorage.length).toBe(0);
});

it("retries an unedited prefilled vision after Undo in an initially blank field", async () => {
  const section = <MonthlyVisionSection {...child} />;
  const previous = { ...savedVision, id: "earlier", yearMonth: "2026-11", encourage: "Celebrate", correct: null };
  client.setQueryData(monthlyKey, { currentYearMonth: "2026-12", visions: [savedVision, previous] });
  await render(section);
  await click("Set Vision");
  expect(field("encourage").value).toBe(previous.encourage);
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Lost response"));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(host.textContent).toContain("Your draft is still here."));
  await render(null);
  const saved = { ...savedVision, encourage: previous.encourage, correct: null, updatedAt: "2026-12-14T00:00:00.000Z" };
  const data = { currentYearMonth: "2026-12", visions: [saved, previous] };
  client.setQueryData(monthlyKey, data);
  await render(section);
  await click("Resume draft");
  await fill({ correct: " " });
  expect(button("Save December 2026 vision for Sam").disabled).toBe(true);
  await fill({ correct: "" });
  expect(button("Save December 2026 vision for Sam").disabled).toBe(false);
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ vision: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(field("encourage")).toBeNull());
  expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get("x-parrot-draft-retry")).toBe("1");
  expect(sessionStorage.length).toBe(0);
});

it("allows the original vision PATCH to be confirmed after a lost response and a review update", async () => {
  const vision = <MonthlyVisionSection {...child} />;
  await render(vision);
  await click("Set Vision");
  await fill({ encourage: "Celebrate" });
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Lost response"));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(host.textContent).toContain("Your draft is still here."));
  const request = vi.mocked(fetch).mock.calls[0][1]!;
  const saved = { ...savedVision, encourage: "Celebrate", reviewNotes: "Updated notes", updatedAt: "2026-12-14T00:00:00.000Z" };
  const data = { currentYearMonth: "2026-12", visions: [saved] };
  await render(null);
  client.setQueryData(monthlyKey, data);
  await render(vision);
  await click("Resume draft");
  expect(button("Save December 2026 vision for Sam").disabled).toBe(false);
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ vision: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(field("encourage")).toBeNull());
  expect(vi.mocked(fetch).mock.calls[0][1]?.body).toBe(request.body);
  expect(new Headers(request.headers).has("x-parrot-draft-retry")).toBe(false);
  expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get("x-parrot-draft-retry")).toBe("1");
  expect(field("encourage")).toBeNull();
  expect(sessionStorage.length).toBe(0);
});

it("does not assume a stale revision was saved when this draft was never submitted", async () => {
  const plan = <AnnualPlanSection {...child} />;
  await render(plan);
  await click("Edit");
  await fill({ characterGoal: "My goal" });
  await render(null);
  const revision = { ...savedPlan, characterGoal: "My goal", updatedAt: "2026-12-10T15:00:00.000Z" };
  client.setQueryData(annualKey, { children: [{ memberId: child.memberId, plans: [revision] }] });
  await render(plan);
  await click("Resume draft");
  expect(button("Save 2026 plan for Sam").disabled).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["Taking turns", "Sharing"])("protects newer edits ending in %s after a child switch and slow save", async final => {
  const plan = <AnnualPlanSection {...child} />;
  client.setQueryData(annualKey, { children: [{ memberId: child.memberId, plans: [] }] });
  await render(plan);
  await click("Create Plan");
  await fill({ characterGoal: "Patience", competencyGoal: "Sharing" });
  const pending = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockReturnValueOnce(pending.promise);
  await click("Save 2026 plan for Sam");
  await waitForUI(() => expect(fetch).toHaveBeenCalledTimes(1));
  const [url, request] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("/api/kids-discipleship/annual-plan");
  expect(request?.method).toBe("POST");
  expect(JSON.parse(request!.body as string)).toEqual({
    memberId: child.memberId, year: 2026, draftId: expect.any(String),
    characterGoal: "Patience", competencyGoal: "Sharing",
  });
  expect(field("characterGoal").matches(":disabled")).toBe(true);
  await render(null);
  await render(plan);
  await click("Resume draft");
  await fill({ competencyGoal: "Taking turns" });
  await fill({ competencyGoal: final });
  const saved = { ...savedPlan, competencyGoal: "Sharing", competencyType: "PERSONAL", id: JSON.parse(request!.body as string).draftId };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ children: [{ memberId: child.memberId, plans: [saved] }] }));
  pending.resolve(Response.json({ plan: saved }));
  await waitForUI(() => {
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(client.isFetching()).toBe(0);
    expect(button("Save 2026 plan for Sam").disabled).toBe(final !== "Sharing");
  });
  expect(field("competencyGoal").value).toBe(final);
});

it("warns on failed device storage, keeps editing, and permits an explicit save", async () => {
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  await render(<AnnualPlanSection {...child} />);
  await click("Edit");
  await fill({ characterGoal: "Waiting" });
  expect(host.textContent).toContain("Keep this page open.");
  await click("Close");
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Keep this page open.");
  await act(async () => {
    Array.from(dialog.querySelectorAll("button")).find(item => item.textContent === "Keep editing")!.click();
  });
  expect(field("characterGoal").value).toBe("Waiting");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ plan: savedPlan }))
    .mockResolvedValueOnce(Response.json({ children: [{ memberId: child.memberId, plans: [savedPlan] }] }));
  await click("Save 2026 plan for Sam");
  await waitForUI(() => expect(field("characterGoal")).toBeNull());
  const [, request] = vi.mocked(fetch).mock.calls[0];
  expect(request?.method).toBe("PATCH");
  expect(JSON.parse(request!.body as string)).toMatchObject({
    planId: savedPlan.id, expectedUpdatedAt: savedPlan.updatedAt, characterGoal: "Waiting",
  });
  expect(field("characterGoal")).toBeNull();
  expect(button("Resume draft")).toBeUndefined();
});

it("leaves a failed offline save in the editor without publishing on reconnect", async () => {
  await render(<MonthlyVisionSection {...child} />);
  await click("Set Vision");
  await fill({ correct: "Discuss patience" });
  onlineManager.setOnline(false);
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Offline"));
  await click("Save December 2026 vision for Sam");
  await waitForUI(() => expect(host.textContent).toContain("Your draft is still here."));
  expect(host.textContent).toContain("Your draft is still here.");
  expect(button("Save December 2026 vision for Sam").disabled).toBe(false);
  await click("Close");
  await act(async () => onlineManager.setOnline(true));
  expect(fetch).toHaveBeenCalledTimes(1);
  await click("Resume draft");
  expect(field("correct").value).toBe("Discuss patience");
});

it("keeps both December editors independent and sends next year’s draft as a new plan", async () => {
  const both = (
    <>
      <AnnualPlanSection {...child} />
      <AnnualPlanSection {...child} year={2027} scrollToAndEdit />
    </>
  );
  await render(both);
  await click("Edit");
  await fill({ characterGoal: "This year’s private draft" });
  expect(field("characterGoal-2027").value).toBe("");
  expect(field("competencyGoal-2027").value).toBe("");
  await fill({ "characterGoal-2027": "Gentleness", "competencyGoal-2027": "Collaboration" });
  expect(field("characterGoal").value).toBe("This year’s private draft");
  const ids = Array.from(host.querySelectorAll("[id]"), el => el.id);
  expect(new Set(ids).size).toBe(ids.length);
  await render(null);
  await render(both);
  expect(host.textContent).toContain("Resume Sam’s 2026 plan?");
  expect(host.textContent).toContain("Resume Sam’s 2027 plan?");
  expect(field("characterGoal-2027")).toBeNull();
  await click("Resume draft");
  await click("Resume draft");
  expect(field("characterGoal-2027").value).toBe("Gentleness");
  expect(fetch).not.toHaveBeenCalled();

  const created = { ...savedPlan, id: "next", year: 2027, characterGoal: "Gentleness", competencyGoal: "Collaboration" };
  vi.mocked(fetch).mockImplementationOnce(async (_, init) => {
    created.id = JSON.parse(String(init?.body)).draftId;
    return Response.json({ plan: created });
  })
    .mockResolvedValueOnce(Response.json({ children: [{ memberId: child.memberId, plans: [created, savedPlan] }] }));
  await click("Save 2027 plan for Sam");
  await waitForUI(() => expect(field("characterGoal-2027")).toBeNull());
  const [, request] = vi.mocked(fetch).mock.calls[0];
  expect(request?.method).toBe("POST");
  expect(JSON.parse(request!.body as string)).toEqual({
    draftId: expect.any(String), year: 2027, memberId: child.memberId,
    characterGoal: "Gentleness", competencyGoal: "Collaboration",
  });
  expect(field("characterGoal").value).toBe("This year’s private draft");
  expect(field("characterGoal-2027")).toBeNull();
});

it("previews only the previous year's saved goals and preserves the new draft over January", async () => {
  const older = { ...savedPlan, year: 2025, characterGoal: "Older goal" };
  const prior = {
    ...savedPlan, characterScripture: "James 1:19", characterAction: "Listen",
    competencyScripture: "Colossians 3:23", competencyAction: "Practice",
    blessingsPlan: "Celebrate together", consequencesPlan: "Pause and discuss", themeVerse: "Psalm 127:3",
    history: ["Old history"], completed: true,
  };
  const plans = { children: [
    { memberId: "sibling", plans: [{ ...prior, characterGoal: "Sibling goal" }] },
    { memberId: child.memberId, plans: [older, prior] },
  ] };
  client.setQueryData(annualKey, plans);
  await render(<AnnualPlanSection {...child} year={2027} scrollToAndEdit />);
  await click("Preview 2026 goals");
  expect(host.textContent).toContain(prior.characterGoal);
  expect(host.textContent).not.toMatch(/Sibling goal|Older goal/);
  expect(field("characterGoal-2027").value).toBe("");
  await click("Start blank");
  expect(field("characterGoal-2027").value).toBe("");
  await click("Preview 2026 goals");
  await click("Carry over 2026 goals");
  expect(field("characterGoal-2027").value).toBe(prior.characterGoal);
  expect(button("Preview 2026 goals")).toBeUndefined();
  await click("Close");
  expect(host.textContent).toContain("Resume Sam’s 2027 plan?");
  await render(null);
  vi.setSystemTime(new Date(2027, 0, 2));
  await render(<AnnualPlanSection {...child} />);
  await click("Resume draft");
  expect(field("competencyGoal").value).toBe(prior.competencyGoal);
  await fill({ characterGoal: "Gentleness", themeVerse: "" });
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockImplementationOnce(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    return Response.json({ plan: { ...body, id: body.draftId } });
  }).mockResolvedValueOnce(Response.json(plans));
  await click("Save 2027 plan for Sam");
  await waitForUI(() => expect(field("characterGoal")).toBeNull());
  const [, request] = vi.mocked(fetch).mock.calls[0];
  expect(request?.method).toBe("POST");
  expect(JSON.parse(String(request?.body))).toEqual({
    draftId: expect.any(String), year: 2027, memberId: child.memberId,
    characterGoal: "Gentleness", characterScripture: "James 1:19", characterAction: "Listen",
    competencyGoal: "Carpentry", competencyScripture: "Colossians 3:23", competencyAction: "Practice",
    competencyType: "PROFESSIONAL", blessingsPlan: "Celebrate together", consequencesPlan: "Pause and discuss", themeVerse: "",
  });
  expect(prior.characterGoal).toBe("Patience");
});

it("starts a new January plan blank without copying an older plan across a gap", async () => {
  vi.setSystemTime(new Date(2028, 0, 1));
  await render(<AnnualPlanSection {...child} />);
  await click("Create Plan");
  expect(field("characterGoal").value).toBe("");
  expect(button("Preview 2026 goals")).toBeUndefined();
  await click("Cancel");
  expect(button("Resume draft")).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

const family = ["Sammy", "Lee", "Ali", "Pat", "Sam"].map(displayName => ({
  id: displayName.toLowerCase(), displayName, isChild: true,
}));

function seedFamily(plans = [savedPlan]) {
  vi.mocked(fetch).mockImplementation(async url => String(url).includes("/spaces")
    ? Response.json({ space: { members: family } })
    : Response.json({ children: [{ memberId: "sam", plans }] }));
  client.setQueryData(["kids-discipleship", "household", "parent"], { space: { members: family } });
  for (const { id } of family) {
    client.setQueryData(["kids-discipleship", "annual-plan", id], {
      children: [{ memberId: id, plans: id === "sam" ? plans : [] }],
    });
    client.setQueryData(["kids-discipleship", "progression", "parent", id], {
      hasAnnualPlan: id === "sam", hasMonthlyVision: id === "sam", hasLogs: id === "sam",
    });
  }
  client.setQueryData(["kids-discipleship", "prayer-focus", "sam"], {});
}

async function visitPage() {
  await render(<KidsDiscipleshipPage />);
  await waitForUI(() => expect(host.querySelector('[role="tab"][aria-selected="true"]')).not.toBeNull());
}

async function createNextYear() {
  await click("Create 2027 plan for Sam");
  await waitForUI(() => expect(button("Save 2027 plan for Sam")).toBeDefined());
}

it("restores the fifth child's plan and monthly context only while the child is authorized", async () => {
  seedFamily();
  await visitPage();
  const tabs = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  await act(async () => tabs()[4].focus());
  expect(host.textContent).toContain("Monthly vision for Sam · December 2026");
  expect(host.textContent).toContain("Monthly review for Sam · December 2026");
  await createNextYear();
  expect(field("characterGoal-2027").value).toBe("");
  await click("Cancel");
  await render(null);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ space: { members: family } }));
  await visitPage();
  expect(tabs()[4].getAttribute("aria-selected")).toBe("true");
  expect(host.textContent).toContain("2027 Annual Plan for Sam");
  expect(field("characterGoal-2027")).toBeNull();
  await click("Create Plan");
  await fill({ "characterGoal-2027": "Private goal" });
  await render(null);
  const refresh = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockClear().mockReturnValueOnce(refresh.promise).mockResolvedValueOnce(Response.json({
    space: { members: family.map(member => ({ ...member, isChild: member.id !== "sam" })) },
  }));
  await render(<KidsDiscipleshipPage />);
  expect(client.isFetching({ queryKey: ["kids-discipleship", "household", "parent"] })).toBe(1);
  expect(tabs()).toHaveLength(0);
  refresh.resolve(new Response(null, { status: 503 }));
  await waitForUI(() => expect(button("Try again")).toBeDefined());
  expect(tabs()).toHaveLength(0);
  await click("Try again");
  await waitForUI(() => expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true"));
  expect(host.textContent).not.toContain("2027 Annual Plan");
  expect(host.textContent).not.toContain("Resume Sam’s 2027 plan?");
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    "/api/prayer-tracker/spaces", "/api/prayer-tracker/spaces",
  ]);
});

it("opens an existing next-year plan and only patches that child's target", async () => {
  const next = { ...savedPlan, id: "next-plan", year: 2027, characterGoal: "Gentleness" };
  seedFamily([savedPlan, next]);
  await visitPage();
  await act(async () => button("Sam").focus());
  await click("Open 2027 plan for Sam");
  expect(field("characterGoal-2027").value).toBe("Gentleness");
  expect(button("Preview 2026 goals")).toBeUndefined();
  await fill({ "characterGoal-2027": "Self-control" });
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).includes("progression-state")) return Response.json({ hasLogs: true });
    return init?.method ? Response.json({ plan: next }) : Response.json({ children: [{ memberId: "sam", plans: [next, savedPlan] }] });
  });
  await click("Save 2027 plan for Sam");
  await waitForUI(() => expect(field("characterGoal-2027")).toBeNull());
  const requests = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method);
  expect(requests).toHaveLength(1);
  const [, request] = requests[0];
  expect(request?.method).toBe("PATCH");
  expect(JSON.parse(String(request?.body))).toMatchObject({
    planId: next.id, memberId: "sam", year: 2027, expectedUpdatedAt: next.updatedAt, characterGoal: "Self-control",
  });
});

it("binds a December action clicked in January to the year shown on that action", async () => {
  seedFamily();
  await visitPage();
  await act(async () => button("Sam").focus());
  vi.setSystemTime(new Date(2027, 0, 1));
  await createNextYear();
  expect(host.textContent).not.toContain("2028 Annual Plan");
  expect(host.querySelectorAll("fieldset")).toHaveLength(1);
  expect(field("characterGoal").value).toBe("");
  await click("Preview 2026 goals");
  await click("Carry over 2026 goals");
  expect(field("competencyGoal").value).toBe("Carpentry");
  expect(button("Save 2027 plan for Sam").disabled).toBe(false);
  expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method)).toBe(true);
});

it("preserves Home and End, ignores another writer's selection and clears selection on sign-out", async () => {
  seedFamily();
  const own = journalSelectionKey("parent", null);
  const partner = journalSelectionKey("partner", null);
  sessionStorage.setItem(partner, JSON.stringify({ memberId: "sam", planYear: 2027 }));
  await visitPage();
  expect(button("Sammy").getAttribute("aria-selected")).toBe("true");
  const move = async (from: string, key: string) => {
    await act(async () => {
      button(from).focus();
      button(from).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
  };
  await move("Sammy", "End");
  await waitForUI(() => expect(button("Sam").getAttribute("aria-selected")).toBe("true"));
  expect(sessionStorage.getItem(own)).toBe(JSON.stringify({ memberId: "sam" }));
  await move("Sam", "Home");
  await waitForUI(() => expect(button("Sammy").getAttribute("aria-selected")).toBe("true"));
  expect(sessionStorage.getItem(own)).toBe(JSON.stringify({ memberId: "sammy" }));
  await render(null);
  clearJournalDrafts("new-session");
  expect(sessionStorage.getItem(own)).toBeNull();
  expect(sessionStorage.getItem(partner)).toBeNull();
});

it("shows both struggles and growth in an Admonition month and explains pending reviews", async () => {
  client.setQueryData(["kids-discipleship", "prayer-focus", child.memberId], {
    stats: {
      nurtureCount: 0, admonitionCount: 2, pendingTagReviews: 1,
      topHeartIssues: ["Dishonesty"], topVirtues: ["Honesty"], topDevelopmentalAreas: [],
    },
  });
  await render(<MonthlyReviewSection {...child} />);
  expect(host.querySelector('[aria-label="Top heart issues observed"]')?.textContent).toBe("Dishonesty");
  expect(host.querySelector('[aria-label="Top virtues observed"]')?.textContent).toBe("Honesty");
  expect(host.textContent).toContain("1 log has tags awaiting review");
});

it("keeps December notes copyable after a refresh without publishing them for January", async () => {
  const key = ["kids-discipleship", "prayer-focus", child.memberId];
  const stats = { nurtureCount: 1, admonitionCount: 0, topHeartIssues: [], topVirtues: [], topDevelopmentalAreas: [] };
  client.setQueryData(key, { stats });
  await render(<MonthlyReviewSection {...child} />);
  const notes = () => host.querySelector("textarea")!;
  await typeText(notes(), "December review notes");
  expect(button("Save December 2026 notes for Sam").disabled).toBe(false);
  await act(async () => {
    client.setQueryData(key, { stats: { ...stats, nurtureCount: 0 } });
  });
  await waitForUI(() => expect(host.textContent).not.toContain("Nurture/Admonition Ratio"));
  expect(host.textContent).not.toContain("NaN%");
  expect(notes().value).toBe("December review notes");
  const january = { currentYearMonth: "2027-01", visions: [savedVision] };
  await act(async () => {
    client.setQueryData(key, { stats });
    client.setQueryData(monthlyKey, january);
  });
  await waitForUI(() => expect(notes().readOnly).toBe(true));
  expect(notes().value).toBe("December review notes");
  expect(button("Save January 2027 notes for Sam")).toBeUndefined();
  await click("Discard notes and open January 2027");
  expect(notes().value).toBe("");
  expect(fetch).not.toHaveBeenCalled();
  await typeText(notes(), "New notes");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json(january));
  await click("Save January 2027 notes for Sam");
  await waitForUI(() => expect(button("Saved!")).toBeDefined());
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({
    memberId: "sam", yearMonth: "2027-01", reviewNotes: "New notes",
  });
});

it("reopens the partner's target after discarding a conflicting draft", async () => {
  seedFamily();
  await visitPage();
  await act(async () => button("Sam").focus());
  await createNextYear();
  await fill({ "characterGoal-2027": "Kindness", "competencyGoal-2027": "Reading" });
  const partnerPlan = { ...savedPlan, id: "other", year: 2027, characterGoal: "Partner's goal" };
  vi.mocked(fetch).mockImplementation(async (_, init) => init?.method
    ? Response.json({}, { status: 409 })
    : Response.json({ children: [{ memberId: child.memberId, plans: [savedPlan, partnerPlan] }] }));
  await click("Save 2027 plan for Sam");
  await waitForUI(() => {
    expect(host.textContent).toContain("The saved plan changed");
    expect(button("Open 2027 plan for Sam")).toBeDefined();
    expect(button("Save 2027 plan for Sam").disabled).toBe(true);
  });
  await click("Discard draft");
  const dialog = document.querySelector('[role="dialog"]')!;
  await act(async () => {
    Array.from(dialog.querySelectorAll("button")).find(item => item.textContent === "Discard draft")!.click();
  });
  await click("Open 2027 plan for Sam");
  expect(field("characterGoal-2027").value).toBe("Partner's goal");
  expect(button("Save 2027 plan for Sam").disabled).toBe(false);
});

it("keeps the copied plan selected through sibling switches, save and reload before the follow-up read", async () => {
  seedFamily();
  await visitPage();
  await act(async () => button("Sam").focus());
  await createNextYear();
  await click("Preview 2026 goals");
  await click("Carry over 2026 goals");
  await fill({ "characterGoal-2027": "Kindness" });
  await click("Close");
  await act(async () => button("Sammy").focus());
  expect(button("Resume draft")).toBeUndefined();
  await act(async () => button("Sam").focus());
  await render(null);

  const read = Promise.withResolvers<Response>();
  const created = { ...savedPlan, characterGoal: "Kindness", year: 2027 };
  vi.mocked(fetch).mockClear().mockImplementation(async (url, init) => {
    if (String(url).includes("/spaces")) return Response.json({ space: { members: family } });
    if (String(url).includes("/progression-state")) return Response.json({ hasLogs: true });
    if (init?.method === "POST") {
      created.id = JSON.parse(String(init.body)).draftId;
      return Response.json({ plan: created }, { status: 201 });
    }
    return read.promise;
  });
  await visitPage();
  await click("Resume draft");
  expect(field("characterGoal-2027").value).toBe("Kindness");
  await click("Save 2027 plan for Sam");
  await waitForUI(() => {
    expect(client.isFetching({ queryKey: annualKey })).toBe(1);
    expect(button("Open 2027 plan for Sam")).toBeDefined();
  });
  expect(button("Create 2027 plan for Sam")).toBeUndefined();
  await click("Open 2027 plan for Sam");
  expect(field("characterGoal-2027").value).toBe("Kindness");
  read.resolve(Response.json({ children: [{ memberId: "sam", plans: [created, savedPlan] }] }));
  await waitForUI(() => expect(client.isFetching({ queryKey: annualKey })).toBe(0));
  expect(button("Save 2027 plan for Sam").disabled).toBe(false);
  await render(null);
  await visitPage();
  expect(host.textContent).toContain("2027 Annual Plan for Sam");
  expect(host.textContent).toContain("Kindness");
  expect(button("Resume draft")).toBeUndefined();
});

async function saveRecoveredPlan(plan: typeof savedPlan, initial: Response, followUp: Response | Promise<Response>) {
  await render(null);
  client.removeQueries({ queryKey: annualKey });
  const saved = { ...plan };
  let reads = 0;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).includes("/spaces")) return Response.json({ space: { members: family } });
    if (String(url).includes("/progression-state")) return Response.json({ hasLogs: true });
    if (!String(url).includes("/annual-plan")) throw new Error(`Unexpected request to ${url}`);
    if (init?.method === "POST") {
      saved.id = JSON.parse(String(init.body)).draftId;
      return Response.json({ plan: saved }, { status: 201 });
    }
    return ++reads === 1 ? initial : followUp;
  });
  await visitPage();
  await waitForUI(() => expect(button("Resume draft")).toBeDefined());
  await click("Resume draft");
  await click(`Save ${saved.year} plan for Sam`);
  await waitForUI(() => expect(reads).toBe(2));
  return saved;
}

it.each(["failed read", "missing child"])("shows the confirmed plan after resuming with a %s", async initial => {
  seedFamily();
  await visitPage();
  await act(async () => button("Sam").focus());
  await createNextYear();
  await fill({ "characterGoal-2027": "Kindness", "competencyGoal-2027": "Reading" });

  const sibling = { memberId: "sammy", plans: [{ ...savedPlan, memberId: "sammy", id: "sibling-plan" }] };
  const followUp = Promise.withResolvers<Response>();
  const saved = await saveRecoveredPlan(
    { ...savedPlan, year: 2027, characterGoal: "Kindness", competencyGoal: "Reading" },
    initial === "failed read" ? new Response(null, { status: 503 }) : Response.json({ children: [sibling] }),
    followUp.promise,
  );
  await waitForUI(() => {
    expect(button("Open 2027 plan for Sam")).toBeDefined();
    expect(host.textContent).toContain("Kindness");
  });
  expect(button("Create Plan")).toBeUndefined();
  if (initial === "missing child") expect(client.getQueryData(annualKey)).toMatchObject({
    children: expect.arrayContaining([sibling]),
  });

  followUp.resolve(new Response(null, { status: 503 }));
  await waitForUI(() => expect(button("Try again")).toBeDefined());
  expect(button("Resume draft")).toBeUndefined();
  await click("Open 2027 plan for Sam");
  expect(field("characterGoal-2027").value).toBe("Kindness");
  expect(button("Save 2027 plan for Sam").disabled).toBe(false);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ children: [{ memberId: "sam", plans: [saved, savedPlan] }] }));
  await click("Try again");
  await waitForUI(() => expect(host.textContent).toContain("Patience"));
  expect(field("characterGoal-2027").value).toBe("Kindness");
});

it("checks the unknown next year after saving only this year's plan during an outage", async () => {
  seedFamily([]);
  await visitPage();
  await act(async () => button("Sam").focus());
  await click("Create Plan");
  await fill({ characterGoal: "Patience", competencyGoal: "Carpentry" });
  const current = await saveRecoveredPlan(savedPlan, new Response(null, { status: 503 }), new Response(null, { status: 503 }));
  await waitForUI(() => expect(button("Check 2027 plan for Sam")?.disabled).toBe(false));
  expect(button("Create 2027 plan for Sam")).toBeUndefined();
  const next = { ...savedPlan, id: "other", year: 2027, characterGoal: "Partner’s goal" };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ children: [{ memberId: "sam", plans: [next, current] }] }));
  await click("Check 2027 plan for Sam");
  await waitForUI(() => expect(field("characterGoal-2027")?.value).toBe("Partner’s goal"));
  expect(button("Open 2027 plan for Sam")).toBeDefined();
});

it("preserves an open review through a temporary household refresh failure", async () => {
  seedFamily();
  const key = ["kids-discipleship", "household", "parent"];
  client.setQueryData(["kids-discipleship", "prayer-focus", "sam"], {
    stats: { nurtureCount: 1, admonitionCount: 0, topHeartIssues: [], topVirtues: [], topDevelopmentalAreas: [] },
  });
  sessionStorage.setItem(journalSelectionKey("parent", null), JSON.stringify({ memberId: "sam" }));
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ space: { members: family } }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ space: { members: family } }));
  await visitPage();
  const notes = () => host.querySelector<HTMLTextAreaElement>("textarea[aria-label^='Review notes']")!;
  await typeText(notes(), "New idea");
  await act(async () => {
    await client.invalidateQueries({ queryKey: key });
  });
  await waitForUI(() => expect(button("Try again")).toBeDefined());
  expect(notes().value).toBe("New idea");
  await click("Try again");
  await waitForUI(() => expect(button("Try again")).toBeUndefined());
  expect(notes().value).toBe("New idea");
});

it("confirms access before showing even the default child's drafts after navigation", async () => {
  seedFamily();
  await visitPage();
  await click("Create Plan");
  await fill({ characterGoal: "Private goal" });
  await click("Close");
  await render(null);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ space: { members: family.slice(1) } }));
  await visitPage();
  expect(button("Lee").getAttribute("aria-selected")).toBe("true");
  expect(button("Resume draft")).toBeUndefined();
});

it("checks for a partner's new plan before opening a blank target on a warm page", async () => {
  seedFamily();
  await visitPage();
  await act(async () => button("Sam").focus());
  await createNextYear();
  await click("Cancel");
  const next = { ...savedPlan, id: "new-plan", year: 2027, characterGoal: "Partner’s goal" };
  const response = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockClear().mockReturnValueOnce(response.promise);
  await click("Create 2027 plan for Sam");
  expect(client.isFetching({ queryKey: annualKey })).toBe(1);
  expect(field("characterGoal-2027")).toBeNull();
  response.resolve(Response.json({ children: [{ memberId: "sam", plans: [next, savedPlan] }] }));
  await waitForUI(() => expect(field("characterGoal-2027")?.value).toBe("Partner’s goal"));
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(["/api/kids-discipleship/annual-plan?memberId=sam"]);
});

it.each(["touchstart", "pointerdown", "keydown", "focusin", "wheel", null])(
  "jumps to Logs only on an idle return (interaction: %s)", async event => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 11, 15));
    vi.stubGlobal("scrollTo", vi.fn());
    seedFamily();
    sessionStorage.setItem(journalSelectionKey("parent", null), JSON.stringify({ memberId: "sam" }));
    await render(<KidsDiscipleshipPage />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(button("Sam").getAttribute("aria-selected")).toBe("true");
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(window.scrollTo).not.toHaveBeenCalled();
    const framework = host.querySelector('a[href="/kids-discipleship/framework"]')!;
    if (event) framework.dispatchEvent(new Event(event, { bubbles: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    if (event) expect(window.scrollTo).not.toHaveBeenCalled();
    else expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" }));
  },
);
