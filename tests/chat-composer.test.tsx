// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatComposer } from "@/components/chat/chat-composer";
import { ChatShell } from "@/components/chat/chat-shell";
import styles from "@/components/chat/thread.module.css";
import { useTranscriptPosition } from "@/components/chat/use-transcript-position";
import { groupChatMessagesIntoTurns } from "@/lib/chat-turns";

vi.mock("@/components/chat-sidebar", () => ({ AppSidebar: () => null }));

const draft = Array.from({ length: 12 }, (_, i) => `Draft line ${i + 1}`).join("\n");
const props = { value: draft, onChange: vi.fn(), onSubmit: vi.fn() };
let root: Root;
let host: HTMLDivElement;
const action = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ addEventListener() {}, removeEventListener() {} }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("fits the thread to keyboard resize and pan, and stops tracking after leaving the chat", async () => {
  const viewport = Object.assign(new EventTarget(), { height: 390, offsetTop: 0 });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 390);
  const resizeThread = vi.fn((resize: () => void) => resize());
  const history = {
    status: "ready" as const, ownerKey: "reader", searchOwner: null, transcriptOwner: null,
    refreshIfStale: vi.fn(), retry: vi.fn(), checkedAfterFailure: false,
  };
  await act(async () => root.render(
    <ChatShell resizeThread={resizeThread} chats={[]} history={history} title="Test" onDelete={vi.fn()} onRename={vi.fn()} onDeleted={vi.fn()}>
      <ChatComposer {...props} inThread />
    </ChatShell>,
  ));
  const shell = host.firstElementChild as HTMLElement;
  const size = () => ["--visible-height", "--visible-top", "--visible-bottom"].map(key => shell.style.getPropertyValue(key));
  expect(size()).toEqual(["390px", "0px", "390px"]);
  viewport.height = 190;
  viewport.dispatchEvent(new Event("resize"));
  expect(size()).toEqual(["190px", "0px", "190px"]);
  vi.stubGlobal("scrollY", 95);
  window.dispatchEvent(new Event("scroll"));
  expect(size()).toEqual(["190px", "0px", "285px"]);
  viewport.offsetTop = 60;
  viewport.dispatchEvent(new Event("scroll"));
  expect(size()).toEqual(["190px", "60px", "345px"]);
  vi.stubGlobal("scrollY", 240);
  window.dispatchEvent(new Event("scroll"));
  expect(size()).toEqual(["190px", "60px", "390px"]);
  vi.stubGlobal("innerHeight", 844);
  Object.assign(viewport, { height: 844, offsetTop: 0 });
  window.dispatchEvent(new Event("resize"));
  expect(size()).toEqual(["844px", "0px", "844px"]);
  viewport.dispatchEvent(new Event("resize"));
  expect(resizeThread).toHaveBeenCalledTimes(6);
  await act(async () => root.render(<ChatComposer {...props} size="hero" layout="stacked" />));
  expect(action("Expand editor")).toBeNull();
  viewport.height = 400;
  window.dispatchEvent(new Event("resize"));
  window.dispatchEvent(new Event("scroll"));
  viewport.dispatchEvent(new Event("resize"));
  expect(size()).toEqual(["844px", "0px", "844px"]);
});

it("uses the empty row before the next frame and grows on the first multiline paste", async () => {
  let measure!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    measure = callback;
    return 1;
  });
  const render = (value: string) => act(async () => root.render(<ChatComposer {...props} inThread value={value} />));
  await render("");
  const field = host.querySelector("textarea")!;
  Object.defineProperty(field, "scrollHeight", { get: () => field.value ? 328 : 44 });
  field.focus();
  expect(field.classList.contains(styles.empty)).toBe(true);
  await render(draft);
  measure(0);
  expect(field.classList.contains(styles.empty)).toBe(false);
  expect(field.style.height).toBe("200px");
  await render("");
  expect(field.style.height).toBe("200px");
  expect(field.classList.contains(styles.empty)).toBe(true);
  await act(async () => action("Expand editor")!.click());
  expect(field.classList.contains(styles.empty)).toBe(false);
  await act(async () => action("Return to chat")!.click());
  expect(field.classList.contains(styles.empty)).toBe(true);
  expect(document.activeElement).toBe(field);
});

it("keeps the pin, a pending scroll, and a reading anchor through viewport clamps", async () => {
  let reflow!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { reflow = callback; }
    observe() {}
    disconnect() {}
  });
  const reader = document.createElement("div");
  const article = document.createElement("article");
  article.getBoundingClientRect = () => new DOMRect(0, -reader.scrollTop, 390, 1000);
  reader.append(document.createElement("div"));
  reader.firstElementChild!.append(article);
  const ref = { current: reader };
  const turns = groupChatMessagesIntoTurns([{ id: "1", sender: "parrot", content: "The last line" }]);
  let height = 220;
  let top = 0;
  Object.defineProperties(reader, {
    clientHeight: { get: () => height },
    scrollHeight: { value: 1000 },
    scrollTop: { get: () => top, set: (value: number) => { top = Math.min(value, 1000 - height); } },
  });
  let resizeThread!: ReturnType<typeof useTranscriptPosition>["resizeThread"];
  function Reader() {
    const { resizeThread: resize } = useTranscriptPosition(ref, turns, true);
    useEffect(() => { resizeThread = resize; }, [resize]);
    return null;
  }
  await act(async () => root.render(<Reader />));
  expect(reader.scrollTop).toBe(780);
  resizeThread(() => {
    // WebKit applies the larger viewport before restoring normal padding.
    reader.scrollTop = 394;
    height = 442;
  });
  expect(reader.scrollTop).toBe(558);
  reader.scrollTop = 310;
  resizeThread(() => { height = 220; });
  expect(reader.scrollTop).toBe(310);
  await act(async () => { reader.dispatchEvent(new Event("scroll")); });
  resizeThread(() => {
    reader.scrollTop = 240;
    height = 442;
  });
  await act(async () => reflow());
  expect(reader.scrollTop).toBe(310);
});

it("uses the same field, selection and submit path through Expand, Escape and Return", async () => {
  await act(async () => root.render(<ChatComposer {...props} inThread />));
  const field = host.querySelector("textarea")!;
  field.focus();
  field.setSelectionRange(5, draft.length - 1, "backward");
  const key = (key: string, isComposing = false) => act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, isComposing }));
  });
  const click = (label: string) => act(async () => {
    action(label)!.focus();
    action(label)!.click();
  });
  await click("Expand editor");
  await key("Escape", true);
  expect(action("Return to chat")?.getAttribute("aria-expanded")).toBe("true");
  await key("Escape");
  expect(action("Expand editor")?.getAttribute("aria-expanded")).toBe("false");
  await click("Expand editor");
  await click("Return to chat");
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe(draft);
  expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([5, draft.length - 1, "backward"]);
  expect(props.onSubmit).not.toHaveBeenCalled();
  await click("Expand editor");
  await key("Enter");
  expect(props.onSubmit).toHaveBeenCalledTimes(1);
  expect(action("Expand editor")).not.toBeNull();
});

it("keeps the transcript from growing during a temporary one-line measurement", async () => {
  let measure!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    measure = callback;
    return 1;
  });
  await act(async () => root.render(<ChatComposer {...props} inThread />));
  const field = host.querySelector("textarea")!;
  const form = field.form!;
  form.style.minHeight = "44px";
  Object.defineProperty(form, "offsetHeight", { value: 200 });
  Object.defineProperty(field, "scrollHeight", {
    get() {
      expect(field.style.height).toBe("auto");
      expect(form.style.minHeight).toBe("200px");
      return 328;
    },
  });
  measure(0);
  expect(field.style.height).toBe("200px");
  expect(form.style.minHeight).toBe("44px");
});

it.each(["Return to chat", "Escape"])("resizes to a shortened draft after %s", async control => {
  let frame: FrameRequestCallback | undefined;
  const measure = () => {
    const pending = frame;
    frame = undefined;
    pending?.(0);
  };
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    frame = callback;
    return 1;
  });
  await act(async () => root.render(<ChatComposer {...props} inThread />));
  const field = host.querySelector("textarea")!;
  Object.defineProperty(field, "scrollHeight", {
    get: () => action("Return to chat") ? 540 : field.value === draft ? 320 : 48,
  });
  measure();
  expect(field.style.height).toBe("200px");
  await act(async () => action("Expand editor")!.click());
  await act(async () => root.render(<ChatComposer {...props} inThread value="A short reply" />));
  measure();
  await act(async () => {
    if (control === "Escape") field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    else action("Return to chat")!.click();
  });
  measure();
  expect(field.style.height).toBe("48px");
});

it("keeps the active end of a selection visible when a word wraps onto another line", async () => {
  let resize!: () => void;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  const value = "Three sparrows are watching the birds in the garden.";
  await act(async () => root.render(<ChatComposer {...props} inThread value={value} />));
  const field = host.querySelector("textarea")!;
  field.style.lineHeight = "20px";
  field.style.paddingTop = "8px";
  field.style.paddingBottom = "8px";
  Object.defineProperty(field, "clientHeight", { value: 50 });
  Object.defineProperty(field, "scrollHeight", { value: 156 });
  const start = value.indexOf("birds") + 1;
  const end = value.indexOf("garden");
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = createRange();
    range.getBoundingClientRect = () => {
      // The prefix ending at "b" fits on the previous line. The whole word wraps.
      expect(range.startContainer.textContent).toBe(value);
      expect(range.startContainer.parentElement?.style.visibility).toBe("hidden");
      return new DOMRect(0, range.startOffset === start ? 43 : 103, 8, 14);
    };
    return range;
  });
  field.setSelectionRange(start, end, "backward");
  field.scrollTop = 100;
  resize();
  expect(field.scrollTop).toBe(40);
  field.setSelectionRange(start, end, "forward");
  resize();
  expect(field.scrollTop).toBe(86);
  expect(field.value).toBe(value);
  expect(host.querySelector("form div")).toBeNull();
});
