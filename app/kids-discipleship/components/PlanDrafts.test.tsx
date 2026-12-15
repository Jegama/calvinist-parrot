// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnnualPlanSection } from "./AnnualPlanSection";
import { MonthlyVisionSection } from "./MonthlyVisionSection";

vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { $id: "parent" }, draftGeneration: null, refresh: async () => true }),
}));

const child = { userId: "parent", memberId: "sam", childName: "Sam" };
const annualKey = ["kids-discipleship", "annual-plan", child.memberId];
const monthlyKey = ["kids-discipleship", "monthly-vision", child.memberId];
const savedPlan = {
  id: "plan-1", year: 2026, updatedAt: "2026-11-02T00:00:00.000Z",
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

async function settle() {
  await act(async () => {
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

function field(id: string) {
  return host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
}

async function fill(values: Record<string, string>) {
  for (const [id, value] of Object.entries(values)) {
    const input = field(id);
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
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
  await click("Save Vision");
  await settle();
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
  expect(button("Save Plan").disabled).toBe(true);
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
  await click("Save Vision");
  await settle();
  const [url, request] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("/api/kids-discipleship/monthly-vision");
  expect(request?.method).toBe("POST");
  expect(JSON.parse(request!.body as string)).toEqual({
    memberId: child.memberId, yearMonth: "2026-12", draftId: expect.any(String), encourage: "Keep private",
  });
  expect(field("encourage").value).toBe("Keep private");
  expect(button("Save Vision").disabled).toBe(true);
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
  await click("Save Plan");
  await settle();
  const request = vi.mocked(fetch).mock.calls[0][1]!;
  const { draftId, ...fields } = JSON.parse(String(request.body));
  const saved = { ...fields, id: draftId, competencyType: "PERSONAL", updatedAt: savedPlan.updatedAt };
  const data = { children: [{ memberId: child.memberId, plans: [saved] }] };
  await render(null);
  client.setQueryData(annualKey, data);
  await render(plan);
  await click("Resume draft");
  expect(button("Save Plan").disabled).toBe(false);
  await fill({ characterGoal: "A different goal" });
  expect(button("Save Plan").disabled).toBe(true);
  await fill({ characterGoal: "Kindness" });
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ plan: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save Plan");
  await settle();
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
  await click("Save Vision");
  await settle();
  await render(null);
  const saved = { ...savedVision, encourage: previous.encourage, correct: null, updatedAt: "2026-12-14T00:00:00.000Z" };
  const data = { currentYearMonth: "2026-12", visions: [saved, previous] };
  client.setQueryData(monthlyKey, data);
  await render(section);
  await click("Resume draft");
  await fill({ correct: " " });
  expect(button("Save Vision").disabled).toBe(true);
  await fill({ correct: "" });
  expect(button("Save Vision").disabled).toBe(false);
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ vision: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save Vision");
  await settle();
  expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get("x-parrot-draft-retry")).toBe("1");
  expect(sessionStorage.length).toBe(0);
});

it("allows the original vision PATCH to be confirmed after a lost response and a review update", async () => {
  const vision = <MonthlyVisionSection {...child} />;
  await render(vision);
  await click("Set Vision");
  await fill({ encourage: "Celebrate" });
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Lost response"));
  await click("Save Vision");
  await settle();
  const request = vi.mocked(fetch).mock.calls[0][1]!;
  const saved = { ...savedVision, encourage: "Celebrate", reviewNotes: "Updated notes", updatedAt: "2026-12-14T00:00:00.000Z" };
  const data = { currentYearMonth: "2026-12", visions: [saved] };
  await render(null);
  client.setQueryData(monthlyKey, data);
  await render(vision);
  await click("Resume draft");
  expect(button("Save Vision").disabled).toBe(false);
  vi.mocked(fetch).mockClear().mockResolvedValueOnce(Response.json({ vision: saved }))
    .mockResolvedValueOnce(Response.json(data));
  await click("Save Vision");
  await settle();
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
  expect(button("Save Plan").disabled).toBe(true);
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
  await click("Save Plan");
  await settle();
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
  await act(async () => {
    pending.resolve(Response.json({ plan: saved }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(field("competencyGoal").value).toBe(final);
  expect(button("Save Plan").disabled).toBe(final !== "Sharing");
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
  await click("Save Plan");
  await settle();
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
  await click("Save Vision");
  await settle();
  expect(host.textContent).toContain("Your draft is still here.");
  expect(button("Save Vision").disabled).toBe(false);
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
  await click("Save 2027 Plan");
  await settle();
  const [, request] = vi.mocked(fetch).mock.calls[0];
  expect(request?.method).toBe("POST");
  expect(JSON.parse(request!.body as string)).toEqual({
    draftId: expect.any(String), year: 2027, memberId: child.memberId,
    characterGoal: "Gentleness", competencyGoal: "Collaboration",
  });
  expect(field("characterGoal").value).toBe("This year’s private draft");
  expect(field("characterGoal-2027")).toBeNull();
});
