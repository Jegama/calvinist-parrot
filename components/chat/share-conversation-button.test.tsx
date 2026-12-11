// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareConversationButton } from "./share-conversation-button";

const token = "a".repeat(43);
const expiresAt = "2027-01-09T14:00:00Z";

describe("owner share controls", () => {
  let host: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  async function click(name: string) {
    const button = Array.from(document.querySelectorAll("button")).find(button =>
      button.getAttribute("aria-label") === name || button.textContent === name);
    expect(button, `button ${name}`).toBeDefined();
    await act(async () => button!.click());
  }

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<ShareConversationButton chatId="chat-a" isAuthenticated />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("only creates on request, selects the fragment link when clipboard is unavailable, and forgets the token on close", async () => {
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ active: false, expiresAt: null }));
    await click("Share conversation");
    expect(fetchMock.mock.calls[0][1]?.method ?? "GET").toBe("GET");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Anyone with the link");
    fetchMock.mockResolvedValueOnce(Response.json({ token, expiresAt }));
    await click("Create link");
    expect(fetchMock.mock.calls[1]).toMatchObject(["/api/web/chats/chat-a/share", {
      method: "POST", body: JSON.stringify({ action: "create" }),
    }]);
    const field = document.querySelector("input")!;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(`${window.location.origin}/share/conversation#${token}`);
    await click("Copy link");
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
    expect(document.querySelector('[role="status"]')?.textContent).toContain("selected");
    expect([window.location.href, document.cookie, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join(" ")).not.toContain(token);

    await click("Close");
    fetchMock.mockResolvedValueOnce(Response.json({ active: true, expiresAt }));
    await click("Share conversation");
    expect(document.querySelector("input")).toBeNull();
    expect(document.body.innerHTML).not.toContain(token);
    expect(document.body.textContent).toContain("Link expires");
    fetchMock.mockResolvedValueOnce(Response.json({ token: "b".repeat(43), expiresAt }));
    await click("Replace link");
    expect(fetchMock.mock.calls[3][1]?.body).toBe(JSON.stringify({ action: "regenerate" }));
    expect(document.querySelector("input")?.value).toContain("b".repeat(43));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await click("Revoke link");
    expect(fetchMock.mock.calls[4][1]?.method).toBe("DELETE");
    expect(document.querySelector("input")).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Link revoked.");
  });

  it("recovers from a concurrent creation by inspecting the active status", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ active: false, expiresAt: null }));
    await click("Share conversation");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await click("Create link");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("already exists");
    fetchMock.mockResolvedValueOnce(Response.json({ active: true, expiresAt }));
    await click("Check status again");
    expect(fetchMock.mock.calls[2][1]?.method ?? "GET").toBe("GET");
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector("input")).toBeNull();
    expect(document.body.textContent).toContain("Replace link");
  });
});
