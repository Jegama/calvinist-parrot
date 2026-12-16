// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/hooks/use-auth";
import ProfilePage from "@/app/profile/page";
import RetiredQaPage from "./page";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => location.pathname }));
vi.mock("@/components/MarkdownWithBibleVerses", () => ({
  MarkdownWithBibleVerses: ({ content }: { content: string }) => <p>{content}</p>,
}));

const reader = { $id: "reader", name: "Fictional reader", labels: [] };
const signedIn = { authenticated: true, user: reader };
const question = { id: "q1", userId: reader.$id, question: "What is patience?", reviewed_answer: "A fictional answer." };
const archive = { questions: [question], profile: null, membership: null, space: null };
const profileKey = ["profile-overview", reader.$id];
const transport = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", transport);
  transport.mockReset();
  router.replace.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

const visit = () => act(async () => {
  history.replaceState(null, "", "/profile#previous-questions");
  root.render(<QueryClientProvider client={client}><AuthProvider><ProfilePage /></AuthProvider></QueryClientProvider>);
});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

it("points directly to Profile's archive and keeps Parrot chat available", async () => {
  await act(async () => root.render(<RetiredQaPage />));
  const links = Array.from(host.querySelectorAll("a"), link => [link.textContent, link.getAttribute("href")]);
  expect(links).toContainEqual(["View previous answers", "/profile#previous-questions"]);
  expect(links).toContainEqual(["Open Parrot chat", "/"]);
});

it("keeps the destination for signed-out readers without loading answers", async () => {
  transport.mockResolvedValueOnce(Response.json({ authenticated: false }));
  await visit();
  expect(router.replace).toHaveBeenCalledWith("/login?continue=answers");
  expect(transport).toHaveBeenCalledTimes(1);
});

it("offers a fresh account check after an outage without showing cached questions", async () => {
  client.setQueryData(["profile-overview", "someone-else"], archive);
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await visit();
  expect(host.textContent).toContain("couldn’t check your account");
  expect(host.textContent).not.toContain(question.question);
  expect(router.replace).not.toHaveBeenCalled();
  transport.mockResolvedValueOnce(Response.json(signedIn)).mockResolvedValueOnce(Response.json(archive));
  await act(async () => host.querySelector("button")!.click());
  await settle();
  expect(host.textContent).toContain(question.question);
  expect(document.activeElement?.id).toBe("previous-questions");
});

it("waits for the archive and focuses the heading before the first question", async () => {
  const pending = Promise.withResolvers<Response>();
  transport.mockResolvedValueOnce(Response.json(signedIn)).mockReturnValueOnce(pending.promise);
  await visit();
  expect(host.textContent).not.toContain("no saved answers");
  await act(async () => pending.resolve(Response.json(archive)));
  await settle();
  expect(document.activeElement?.id).toBe("previous-questions");
  const trigger = Array.from(host.querySelectorAll("button")).find(item => item.textContent === question.question)!;
  await act(async () => trigger.click());
  expect(host.textContent).toContain(question.reviewed_answer);
});

it("distinguishes a failed read from an empty archive and offers chat after retry", async () => {
  transport.mockResolvedValueOnce(Response.json(signedIn)).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await visit();
  await settle();
  expect(host.textContent).not.toContain("no saved answers");
  transport.mockResolvedValueOnce(Response.json({ ...archive, questions: [] }));
  await act(async () => Array.from(host.querySelectorAll("button")).find(item => item.textContent === "Try again")!.click());
  await settle();
  expect(host.textContent).toContain("no saved answers");
  expect(host.querySelector('a[href="/"]')?.textContent).toBe("Open Parrot chat");
});

it.each(["expired", "changed", "missing owner", "other profile"])("hides answers after a session mismatch (%s)", async reason => {
  const result = reason === "expired" ? new Response(null, { status: 401 }) : Response.json({
    ...archive,
    profile: reason === "other profile" ? { appwriteUserId: "other" } : null,
    questions: reason === "other profile" ? [question]
      : [question, { ...question, id: "other", userId: reason === "changed" ? "other" : null }],
  });
  transport.mockResolvedValueOnce(Response.json(signedIn)).mockResolvedValueOnce(result);
  await visit();
  await settle();
  expect(host.textContent).not.toContain(question.question);
  expect(client.getQueryData(profileKey)).toBeUndefined();
  expect(host.querySelector('a[href="/login?continue=answers"]')?.textContent).toContain("Sign in");
});

it("ignores a late archive reply and requests a new document when the reader changes accounts", async () => {
  const previous = Promise.withResolvers<Response>();
  transport.mockResolvedValueOnce(Response.json(signedIn)).mockReturnValueOnce(previous.promise);
  await visit();
  await act(async () => { window.dispatchEvent(new Event("blur")); });
  transport.mockResolvedValueOnce(Response.json({ authenticated: true, user: { $id: "other" } }));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(host.textContent).toContain("account may have changed");
  await act(async () => previous.resolve(Response.json(archive)));
  await settle();
  expect(host.textContent).not.toContain(question.question);
  expect(client.getQueryData(profileKey)).toBeUndefined();

  // Replacing the same fragment only scrolls the old document.
  const original = window;
  const destination = Object.assign(new URL(location.href), { reload: vi.fn(), replace: vi.fn() });
  vi.stubGlobal("window", Object.create(original, { location: { value: destination } }));
  try {
    host.querySelector("button")!.click();
    expect(destination.reload).toHaveBeenCalledOnce();
    expect(destination.replace).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal("window", original);
  }
});
