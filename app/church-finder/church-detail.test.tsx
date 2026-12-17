// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { normalizedCore, rawEvaluation } from "@/tests/fixtures/church-evaluation";
import type { ChurchDetail, ChurchEvaluationRecord } from "@/types/church";
import { ChurchDetailDialog } from "./components/church-detail-dialog";

const { admin } = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/admin", () => ({ isClientAdminUser: admin }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }) }));

const church: ChurchDetail = {
  id: "fictional", website: "https://meadow.example/visit", name: "Meadow Church",
  city: "Meadow", state: "North", latitude: null, longitude: null, confessionAdopted: false,
  denomination: { label: "Baptist", confidence: 0.93, signals: [] }, status: null,
  coverageRatio: null, badges: [], serviceTimes: [{ id: "morning", label: "Sunday 10 am" }],
  email: null, phone: null, evaluation: null,
  addresses: [{
    id: "primary", isPrimary: true, street1: "34 River Road", street2: "Suite 5", city: "Meadow", state: "North",
    postCode: "12345", sourceUrl: "https://meadow.example/visit", latitude: null, longitude: null,
  }],
  bestPages: { beliefs: "https://meadow.example/beliefs", confession: null, about: null, leadership: null },
};

const evaluation: ChurchEvaluationRecord = {
  id: "evaluation", status: "not_endorsed", badges: [], coreOnSiteCount: 7, coreTotalCount: 10,
  coverageRatio: 0.8, secondary: null, tertiary: null, createdAt: "2026-12-01T00:00:00.000Z",
  coreDoctrines: { ...normalizedCore, character_of_god: "unknown", return_and_judgment: "false" },
  raw: {
    metadata: { ...rawEvaluation.metadata!, confession_inferred_core: ["trinity"], source_pages: [] },
    church: {
      ...rawEvaluation.church,
      confession: { adopted: true, name: "Test confession", source_url: "https://meadow.example/confession" },
      notes: [
        { label: "return_and_judgment", text: "Our position differs.", source_url: "https://meadow.example/beliefs" },
        { label: "Christ Deity Humanity", text: "First excerpt.", source_url: "https://meadow.example/first" },
        { label: "christ_deity_humanity", text: "Second excerpt.", source_url: "https://meadow.example/second" },
      ],
    },
  },
};

let root: ReturnType<typeof createRoot>;
let client: QueryClient;
const close = vi.fn();
const onCloseAutoFocus = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  admin.mockReturnValue(false);
  client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  // Radix defers focus restoration and removal from its focus stack by one task.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  document.body.replaceChildren();
  client.clear();
  vi.unstubAllGlobals();
});

async function show(detail: ChurchDetail | null, open = true) {
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <ChurchDetailDialog church={detail} open={open} onOpenChange={close} onCloseAutoFocus={onCloseAutoFocus} />
    </QueryClientProvider>
  ));
}

function button(text: string) {
  return Array.from(document.querySelectorAll("button")).find(element => element.textContent?.trim() === text)!;
}

it("keeps focus on the same heading as details load and leaves Close outside the scrollable region", async () => {
  await show(null);
  const title = document.querySelector('[role="dialog"] h2');
  expect(document.activeElement).toBe(title);
  await show({ ...church, evaluation });
  expect(document.activeElement).toBe(title);
  expect(title?.textContent).toBe(church.name);
  const details = document.querySelector<HTMLElement>('[role="region"][aria-label="Church details"]')!;
  expect(details.tabIndex).toBe(0);
  expect(details.contains(button("Core doctrines"))).toBe(true);
  expect(details.contains(title)).toBe(false);
  expect(details.contains(button("Close"))).toBe(false);
});

it("shows the historic Reformed badge in place of a generic recommendation for an adopted confession", async () => {
  await show({ ...church, confessionAdopted: true, evaluation: { ...evaluation, status: "recommended" } });
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector(".status--confessional")?.textContent).toBe("Historic Reformed (Confessional)");
  expect(dialog.textContent).not.toContain("Recommended");
  expect(dialog.textContent).toContain("Test confession");
});

it("shows visit details first and distinguishes confidence, confession, missing evidence and explicit differences", async () => {
  await show({ ...church, evaluation, confessionAdopted: true });
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toMatch(/Service times.*Sunday 10 am.*Meeting address.*34 River Road, Suite 5.*12345.*Evaluation evidence/);
  expect(dialog.querySelector("a")?.href).toBe(church.website);
  expect(dialog.textContent).toContain("Denomination confidence 93%");
  expect(dialog.textContent).toContain("How certain we are about the denomination.");
  expect(dialog.textContent).toContain("Evidence found for 8 of 10 essentials");
  expect(dialog.textContent).toContain("7 affirmed directly and 1 through an adopted confession");
  expect(dialog.textContent).not.toContain("80%");
  expect(dialog.textContent).toContain("Historic Reformed (Confessional)");
  expect(dialog.textContent).toContain("Not Endorsed");
  expect(dialog.textContent).toContain("No statement found for 1 essential");
  expect(dialog.textContent).toContain("The church states a different belief on Return & Judgment.");
  expect(dialog.querySelector('a[href^="mailto:contact@"]')?.textContent).toBe("Suggest a correction");
  expect(dialog.textContent).not.toContain("Admin Actions");
  await act(async () => button("View sources").click());
  expect(dialog.querySelector('a[href="https://meadow.example/beliefs"]')).toBeTruthy();
  expect(dialog.querySelector('a[href="https://meadow.example/confession"]')).toBeTruthy();
  await act(async () => button("Core doctrines").click());
  expect(dialog.textContent).toContain("Affirmed through Test confession");
  expect(dialog.textContent).toContain("Our position differs.");
  expect(dialog.textContent).toContain("First excerpt.");
  expect(dialog.textContent).toContain("Second excerpt.");
});

it("keeps absent facts separate from a real zero and preserves admin actions and close focus", async () => {
  await show(null);
  expect(document.body.textContent).toContain("Loading church details");
  await show({ ...church, denomination: { label: null, confidence: null, signals: [] }, serviceTimes: [], addresses: [] });
  expect(document.body.textContent).toContain("Contact the church for service times");
  expect(document.body.textContent).toContain("Contact the church for the meeting location");
  expect(document.body.textContent).toContain("We have not evaluated this church yet.");
  expect(document.body.textContent).not.toContain("%");
  admin.mockReturnValue(true);
  await show({ ...church, denomination: { ...church.denomination, confidence: 0 } });
  expect(document.body.textContent).toContain("Denomination confidence 0%");
  expect(button("Re-evaluate")).toBeTruthy();
  expect(button("Delete")).toBeTruthy();
  await act(async () => button("Close").click());
  expect(close).toHaveBeenCalledWith(false);
  await show(church, false);
  await vi.waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledOnce());
});
