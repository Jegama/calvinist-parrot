// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { act, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { JournalRemovalWarning, JournalSession } from "@/components/journal-session";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { useJournalDraft } from "@/hooks/use-journal-draft";
import { clearJournalDrafts, journalScope, verifyJournalResponse, writeJournalDraft } from "@/lib/journal-draft";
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
      <JournalRemovalWarning />
      <h1>{user?.$id}</h1>
      <button onClick={() => setReview("Unsaved review notes")}>Review</button>
      <p>{review}</p>
      <button onClick={() => draft.start({ entryText: "" })}>Open</button>
      <button onClick={() => draft.update({ entryText: text })}>Write</button>
      <button onClick={() => draft.update({ entryText: updated })}>Edit</button>
      <button onClick={async () => setRequest((await draft.prepare()).draftId)}>Send</button>
      <button onClick={async () => (await draft.prepare()).confirm()}>Save</button>
      <button onClick={draft.discard}>Discard</button>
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
const editor = () => document.querySelector<HTMLElement>("body > aside");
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

it.each(["Save", "Discard"])("warns and redacts the local text after a failed %s removal, then retries", async action => {
  const [key] = Object.keys(window.sessionStorage);
  const blocked = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "removeItem").mockImplementation(() => {
    throw new Error("Storage blocked");
  });
  await click(action);
  await vi.waitFor(() => expect(host.textContent).toContain("Retry removal"));
  expect(window.sessionStorage.getItem(key)).toBe("");
  expect(host.textContent).not.toContain("Resume");
  expect(editor()).toBeNull();
  blocked.mockRestore();
  await click("Retry removal");
  expect(window.sessionStorage.getItem(key)).toBeNull();
  expect(host.textContent).not.toContain("Retry removal");
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
});

it("warns before reload while removal and redaction fail and retries for the original account on return", async () => {
  const [key] = Object.keys(window.sessionStorage);
  const storage = Object.getPrototypeOf(window.sessionStorage);
  const blocked = () => { throw new Error("Storage blocked"); };
  const remove = vi.spyOn(storage, "removeItem").mockImplementation(blocked);
  const write = vi.spyOn(storage, "setItem").mockImplementation(blocked);
  await click("Discard");
  expect(host.textContent).toContain("Retry removal");
  expect(window.sessionStorage.getItem(key)).toContain(text);
  expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  await transition("blur");
  owner = "partner";
  await transition("focus");
  expect(host.textContent).not.toContain("Retry removal");
  expect(host.textContent).not.toContain("Resume");
  const warning = vi.spyOn(window, "confirm").mockReturnValue(false);
  const link = document.createElement("a");
  link.href = "#other";
  link.addEventListener("click", event => event.preventDefault());
  host.append(link);
  link.click();
  expect(warning).not.toHaveBeenCalled();
  link.remove();
  remove.mockRestore();
  write.mockRestore();
  await transition("blur");
  owner = "author";
  await transition("focus");
  expect(host.textContent).not.toContain("Resume");
  expect(window.sessionStorage.getItem(key)).toBeNull();
});

it("does not retry a removal over newer writing from another document at the same key", async () => {
  const [key] = Object.keys(window.sessionStorage);
  const earlier = JSON.parse(window.sessionStorage.getItem(key)!);
  const blocked = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "removeItem").mockImplementation(() => {
    throw new Error("Storage blocked");
  });
  await click("Discard");
  blocked.mockRestore();
  const next = JSON.stringify({ ...earlier, fields: { entryText: updated } });
  window.sessionStorage.setItem(key, next);
  await click("Retry removal");
  expect(window.sessionStorage.getItem(key)).toBe(next);
  expect(host.textContent).not.toContain("Retry removal");
  await click("Resume");
  expect(editor()?.textContent).toBe(updated);
});

it("does not erase unobserved durable text when access returns after an entirely blocked edit", async () => {
  const key = journalScope({ kind: "annual", userId: owner, memberId: "sam", period: 2026 }, null) + "existing";
  const storage = Object.getPrototypeOf(window.sessionStorage);
  const blocked = () => { throw new Error("Storage blocked"); };
  const get = vi.spyOn(storage, "getItem").mockImplementation(blocked);
  const set = vi.spyOn(storage, "setItem").mockImplementation(blocked);
  await act(async () => writeJournalDraft(key, text));
  get.mockRestore();
  set.mockRestore();
  window.sessionStorage.setItem(key, updated);
  await act(async () => writeJournalDraft(key, text + " after restore"));
  expect(window.sessionStorage.getItem(key)).toBe(updated);
  await act(async () => writeJournalDraft(key, null));
  expect(window.sessionStorage.getItem(key)).toBe(updated);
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

it("removes the text on sign-out when the browser blocks deletion but permits a blank replacement", async () => {
  const [personal] = Object.keys(window.sessionStorage);
  const log = journalScope({ kind: "log", userId: owner, memberId: "child" }, null) + "private";
  window.sessionStorage.setItem(log, updated);
  window.sessionStorage.setItem("unrelated", "keep");
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "removeItem").mockImplementation(() => {
    throw new Error("Removal blocked");
  });
  await click("Sign out");
  expect(window.sessionStorage.getItem(personal)).toBe("");
  expect(window.sessionStorage.getItem(log)).toBe("");
  expect(window.sessionStorage.getItem("unrelated")).toBe("keep");
  expect(editor()).toBeNull();
});

it("never blanks a newer session’s draft when retiring an older document", async () => {
  const [older] = Object.keys(window.sessionStorage);
  const newer = journalScope({ kind: "personal", userId: owner }, "later") + "newer";
  window.sessionStorage.setItem(newer, updated);
  vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "removeItem").mockImplementation(() => {
    throw new Error("Removal blocked");
  });
  clearJournalDrafts("later");
  expect(window.sessionStorage.getItem(older)).toBe("");
  expect(window.sessionStorage.getItem(newer)).toBe(updated);
});
