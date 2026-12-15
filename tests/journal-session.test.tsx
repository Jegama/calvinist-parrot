// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { JournalSession } from "@/components/journal-session";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useJournalDraft } from "@/hooks/use-journal-draft";
import { clearJournalDrafts, journalScope, verifyJournalResponse } from "@/lib/journal-draft";
import { chatLogoutCookie } from "@/lib/question-draft";

const schema = z.object({ entryText: z.string() });
const transport = vi.fn<typeof fetch>();
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let owner: string;
const text = "A private journal draft";
const updated = text + " in progress";

function Editor() {
  const { user, logout } = useAuth();
  const [request, setRequest] = useState("");
  const [review, setReview] = useState("");
  const draft = useJournalDraft({ kind: "personal", userId: user?.$id ?? "", schema });
  return (
    <section>
      <h1>{user?.$id}</h1>
      <button onClick={() => setReview("Unsaved review notes")}>Review</button>
      <p>{review}</p>
      <button onClick={() => draft.start({ entryText: "" })}>Open</button>
      <button onClick={() => draft.update({ entryText: text })}>Write</button>
      <button onClick={() => draft.update({ entryText: updated })}>Edit</button>
      <button onClick={async () => setRequest((await draft.prepare()).draftId)}>Send</button>
      <output>{request}</output>
      <button onClick={() => void logout()}>Sign out</button>
      {draft.available && <button onClick={draft.resume}>Resume</button>}
      {draft.editing && createPortal(<aside>{draft.fields?.entryText}</aside>, document.body)}
      {draft.failed && <span>Storage failed</span>}
    </section>
  );
}

const click = (label: string) => act(async () => {
  Array.from(host.querySelectorAll("button")).find(button => button.textContent === label)!.click();
});
const transition = (name: string) => act(async () => {
  window.dispatchEvent(Object.assign(new Event(name), { persisted: true }));
});
const editor = () => document.querySelector("aside");
const visit = (away = false) => act(async () => {
  root.render(
    <QueryClientProvider client={client}>
      <AuthProvider>{away ? null : <JournalSession><Editor /></JournalSession>}</AuthProvider>
    </QueryClientProvider>,
  );
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Full"); } });
  vi.stubGlobal("fetch", transport);
  owner = "author";
  transport.mockImplementation(async url => url === "/api/auth/me"
    ? Response.json({ authenticated: true, user: { $id: owner } }) : Response.json({ success: true }));
  host = document.createElement("div");
  document.body.append(host);
  client = new QueryClient();
  root = createRoot(host);
  await visit();
  await click("Open");
  await click("Write");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  vi.restoreAllMocks();
  clearJournalDrafts(null);
  window.sessionStorage.clear();
  document.cookie = chatLogoutCookie + "=; Path=/; Max-Age=0";
  vi.unstubAllGlobals();
});

it.each([["blur", "focus"], ["pagehide", "pageshow"]])("masks the portal on %s and resets the editor before a different account sees it", async (hide, show) => {
  expect(editor()?.textContent).toBe(text);
  await transition(hide);
  expect(editor()?.style.display).toBe("none");
  const pending = Promise.withResolvers<Response>();
  transport.mockReturnValueOnce(pending.promise);
  await transition(show);
  expect(editor()?.style.display).toBe("none");
  await act(async () => pending.resolve(Response.json({ authenticated: true, user: { $id: "partner" } })));
  expect(host.querySelector("h1")?.textContent).toBe("partner");
  expect(editor()).toBeNull();
  expect(host.textContent).not.toContain("Resume");
  await click("Open");
  expect(editor()?.textContent).toBe("");
});

it("retains same-owner edits through failed verification and retry", async () => {
  await click("Review");
  transport.mockRejectedValueOnce(new TypeError("Offline"));
  await act(async () => { verifyJournalResponse(new Response(null, { status: 412 })); });
  expect(editor()?.style.display).toBe("none");
  await click("Check again");
  expect(editor()?.style.display).not.toBe("none");
  expect(editor()?.textContent).toBe(text);
  expect(host.textContent).toContain("Unsaved review notes");
});

it("rechecks the account on client navigation and leaves another person's draft private", async () => {
  await visit(true);
  owner = "partner";
  await visit();
  expect(host.textContent).not.toContain("Resume");
  await visit(true);
  owner = "author";
  await visit();
  await click("Resume");
  expect(editor()?.textContent).toBe(text);
});

it("leaves the durable snapshot intact when a changed submission exceeds quota", async () => {
  await click("Send");
  const [key] = Object.keys(window.sessionStorage);
  await vi.waitFor(() => expect(host.querySelector("output")?.textContent).toMatch(/^.{8}-.{4}-8.{3}-[89ab].{3}-.{12}$/));
  const prior = window.sessionStorage.getItem(key);
  expect(prior).toContain(text);
  const full = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("Full"); });
  await click("Edit");
  expect(window.sessionStorage.getItem(key)).toBe(prior);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  await visit(true);
  const closeAfterBack = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(closeAfterBack);
  expect(closeAfterBack.defaultPrevented).toBe(true);
  await visit();
  await click("Resume");
  expect(editor()?.textContent).toBe(updated);
  expect(host.textContent).toContain("Storage failed");
  full.mockRestore();
  await click("Write");
  expect(host.textContent).not.toContain("Storage failed");
});

it("clears all journal surfaces and the memory fallback on confirmed sign-out", async () => {
  for (const kind of ["log", "annual", "monthly"] as const) {
    const scope = journalScope({ kind, userId: owner, memberId: "child" }, null);
    window.sessionStorage.setItem(scope + "private", text);
  }
  window.sessionStorage.setItem("unrelated", "keep");
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementation(() => { throw new Error("Full"); });
  await click("Edit");
  await click("Sign out");
  expect(Object.keys(window.sessionStorage)).toEqual(["unrelated"]);
  expect(editor()).toBeNull();
  expect(document.cookie).toContain(chatLogoutCookie + "=");
});
