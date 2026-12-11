// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SharedConversation } from "./shared-conversation";
import { afterLoginPath } from "@/lib/mcp/auth-return";
import { pendingShareToken, resumeSharePath, saveShareContinuation } from "@/lib/share-continuation";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const transport = vi.fn<typeof fetch>();
const token = "A".repeat(43);
let container: HTMLDivElement;
let root: Root;
const viewer = () => <QueryClientProvider client={new QueryClient()}><SharedConversation /></QueryClientProvider>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", transport);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  history.replaceState(null, "", `/share/conversation#${token}`);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(item => item.textContent === label)!;
  await act(async () => button.click());
}

async function open() {
  transport.mockResolvedValueOnce(Response.json({ messages: [
    { sender: "user", content: "A private question" },
    { sender: "parrot", content: "Read John 3:16. ![diagram](https://image.example/pixel) [Source](https://example.org)" },
  ] }));
  await click("Open shared conversation");
}

it("serves a generic shell and sends only a deliberate POST to read a snapshot", async () => {
  const shell = new DOMParser().parseFromString(renderToStaticMarkup(viewer()), "text/html");
  expect(shell.body.innerHTML).not.toContain(token);
  expect(shell.querySelector("button")?.disabled).toBe(true);
  await act(async () => root.render(viewer()));
  expect(container.querySelector("button")?.disabled).toBe(false);
  expect(transport).not.toHaveBeenCalled();
  expect(container.innerHTML).not.toContain(token);
  await open();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith("/api/web/shared/read", expect.objectContaining({
    method: "POST", body: JSON.stringify({ token }), cache: "no-store", referrerPolicy: "no-referrer",
  }));
  expect(document.activeElement?.textContent).toBe("Conversation transcript");
  expect(container.textContent).toContain("A private question");
  expect(container.querySelector("img")).toBeNull();
  expect(container.querySelector("a")?.rel).toContain("noreferrer");
  expect(container.querySelector("textarea")).toBeNull();
  expect(sessionStorage.length).toBe(0);
  await act(async () => {
    history.replaceState(null, "", `/share/conversation#${"B".repeat(43)}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(container.textContent).not.toContain("A private question");
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([["Sign in", "/login"], ["Create an account", "/register"]])("resumes a guest copy after %s without putting the secret in auth URLs", async (choice, path) => {
  await act(async () => root.render(viewer()));
  await open();
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await click("Continue in my account");
  expect(document.activeElement?.textContent).toMatch(/Sign in or create an account/);
  expect(pendingShareToken()).toBeNull();
  await click(choice);
  expect(router.push).toHaveBeenCalledWith(path + "?continue=share");
  expect(pendingShareToken()).toBe(token);
  expect(afterLoginPath()).toBe(resumeSharePath);
  await act(async () => root.render(null));
  history.replaceState(null, "", resumeSharePath);
  transport.mockResolvedValueOnce(Response.json({ chatId: "new-viewer-chat" }));
  await act(async () => root.render(viewer()));
  expect(transport).toHaveBeenLastCalledWith("/api/web/shared/continue", expect.objectContaining({ body: JSON.stringify({ token }) }));
  expect(router.replace).toHaveBeenCalledWith("/new-viewer-chat");
  expect(pendingShareToken()).toBeNull();
});

it("discards the transcript when continuation finds it revoked", async () => {
  await act(async () => root.render(viewer()));
  await open();
  transport.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await click("Continue in my account");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
  expect(container.textContent).not.toContain("A private question");
  expect(router.replace).not.toHaveBeenCalled();
});

it("follows each message's footnote and backlink without changing the secret fragment", async () => {
  await act(async () => root.render(viewer()));
  transport.mockResolvedValueOnce(Response.json({ messages: [
    { sender: "user", content: "First question[^1].\n\n[^1]: Author's note." },
    { sender: "parrot", content: "Answer[^1] to the question[^1].\n\n[^1]: Parrot's note." },
  ] }));
  await click("Open shared conversation");
  const refs = [...container.querySelectorAll<HTMLButtonElement>("sup button")];
  expect(refs).toHaveLength(3);
  for (const [index, ref] of refs.entries()) {
    const noteHeading = document.getElementById(ref.getAttribute("aria-describedby")!);
    expect(noteHeading?.textContent).toBe("Footnotes");
    await act(async () => ref.click());
    const note = document.activeElement!;
    expect(note.tagName).toBe("LI");
    expect(note.textContent).toContain(index === 0 ? "Author's note" : "Parrot's note");
    await act(async () => note.querySelectorAll<HTMLButtonElement>("button")[index === 2 ? 1 : 0].click());
    expect(document.activeElement).toBe(ref);
    expect(location.hash).toBe("#" + token);
  }
  const ids = [...container.querySelectorAll("[id]")].map(element => element.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("does not redeem an expired tab-local intent", async () => {
  saveShareContinuation(token);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31 * 60_000);
  try {
    history.replaceState(null, "", resumeSharePath);
    await act(async () => root.render(viewer()));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
    expect(transport).not.toHaveBeenCalled();
    expect(afterLoginPath()).toBe("/");
  } finally {
    vi.restoreAllMocks();
  }
});
