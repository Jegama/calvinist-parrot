// @vitest-environment jsdom
import { act, Profiler, useEffect, useRef, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ path: "/", name: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => page.path }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: page.name ? {} : null, displayName: page.name, loading: false }) }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => <button>Theme</button> }));
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: ComponentProps<"a"> & { prefetch: boolean }) => <a {...props} data-next-link="" data-prefetch={prefetch} />,
}));

import { Header } from "@/components/Header";
import { HeaderConfigProvider, useHeaderConfig } from "@/components/providers/header-config-provider";

function Transcript({ disabled }: { disabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { setConfig } = useHeaderConfig();
  useEffect(() => {
    setConfig({ scrollContainer: ref.current, disableShrinking: disabled });
    return () => setConfig({ scrollContainer: null, disableShrinking: false });
  }, [disabled, setConfig]);
  return <div ref={ref} data-testid="transcript"><textarea /></div>;
}

const headerCommit = vi.fn();

function Harness({ chat = true, disabled = false }: { chat?: boolean; disabled?: boolean }) {
  return <HeaderConfigProvider><Profiler id="header" onRender={headerCommit}><Header /></Profiler>{chat && <Transcript disabled={disabled} />}</HeaderConfigProvider>;
}

describe("header scroll source", () => {
  let root: Root;
  let container: HTMLDivElement;
  let notifyResize: (entries: ResizeObserverEntry[]) => void;
  let disconnect: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    page.path = "/";
    page.name = "";
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("scrollY", 0);
    headerCommit.mockClear();
    disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: (entries: ResizeObserverEntry[]) => void) { notifyResize = callback; }
      observe = vi.fn();
      disconnect = disconnect;
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    expect(disconnect).toHaveBeenCalled();
    container.remove();
    document.body.style.removeProperty("--app-header-height");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["/devotional", "/devotional", "page"],
    ["/documentation-parrot-chat", "/about", "location"],
    ["/llm-evaluation-dashboard/framework", "/llm-evaluation-dashboard", "location"],
    ["/church-finder/guide", "/church-finder", "location"],
  ])("keeps navigation usable on %s and marks the current destination", async (path, href, current) => {
    page.path = path;
    await act(async () => { root.render(<Harness chat={false} />); });
    const header = container.querySelector("header")!;
    const row = header.firstElementChild as HTMLElement;
    const height = () => [header.style.paddingTop, row.style.height, header.style.paddingBottom];
    const initial = height();
    expect(header.textContent).toContain("Theme");
    vi.stubGlobal("scrollY", 700);
    await act(async () => { window.dispatchEvent(new Event("scroll")); });
    expect(height()).toEqual(["0.25rem", "2.5rem", "0.25rem"]);
    if (path === "/devotional") expect(height()).toEqual(initial);
    else expect(initial).toEqual(["0.5rem", "3.5rem", "0.5rem"]);
    const more = [...header.querySelectorAll("button")].find(button => button.textContent === "More")!;
    expect(more.closest('[inert], [aria-hidden="true"]')).toBeNull();
    if (href === "/llm-evaluation-dashboard") {
      expect(header.querySelector('nav button[aria-current="location"]')?.textContent).toBe("Labs");
    } else {
      expect(header.querySelector("nav [aria-current]")?.getAttribute("href")).toBe(href);
    }
    await act(async () => {
      more.focus();
      more.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const selected = document.querySelectorAll('[role="menuitem"][aria-current]');
    expect(selected).toHaveLength(1);
    expect(selected[0].getAttribute("href")).toBe(href);
    expect(selected[0].getAttribute("aria-current")).toBe(current);
    // The dynamic devotional needs a document navigation to restore on Back.
    // Exercise both the rendered desktop links and the portaled mobile items.
    expect(document.querySelectorAll('a[href="/about"]')).toHaveLength(2);
    for (const link of document.querySelectorAll("a")) {
      expect(link.hasAttribute("target")).toBe(false);
      expect(link.hasAttribute("data-next-link")).toBe(path !== "/devotional");
      if (path !== "/devotional") expect(link.getAttribute("data-prefetch")).toBe("false");
    }
  });

  it("opens More below its trigger even when the full menu would fit better above", async () => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(375);
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(320);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-radix-popper-content-wrapper") ? 460 : 0;
    });
    await act(async () => { root.render(<Harness />); });
    const more = [...container.querySelectorAll("button")].find(button => button.textContent === "More")!;
    vi.spyOn(more, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 180, 46, 32));
    await act(async () => {
      more.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.getAttribute("data-side")).toBe("bottom");
    expect(menu.querySelector('a[href="/sermon-evaluation"]')).not.toBeNull();
  });

  it("gives each account destination one native focus target and labels the signed-in profile", async () => {
    page.path = "/login";
    await act(async () => { root.render(<Harness chat={false} />); });
    expect(container.querySelector('a[href="/login"]')?.getAttribute("aria-current")).toBe("page");
    expect(container.querySelector('a[href="/register"]')).not.toBeNull();
    expect(container.querySelector("a button")).toBeNull();
    page.path = "/profile";
    page.name = "A very long account display name";
    await act(async () => { root.render(<Harness chat={false} />); });
    const profiles = container.querySelectorAll('a[href="/profile"]');
    expect(profiles).toHaveLength(1);
    expect(profiles[0].getAttribute("aria-label")).toContain("Profile");
    expect(profiles[0].getAttribute("aria-label")).toContain(page.name);
    expect(profiles[0].getAttribute("aria-current")).toBe("page");
    expect(profiles[0].querySelector("button, a, [tabindex]")).toBeNull();
    page.path = "/devotional";
    await act(async () => { root.render(<Harness chat={false} />); });
    expect(container.querySelector('a[href="/profile"]:not([data-next-link])')?.getAttribute("aria-label")).toContain(page.name);
  });

  it("follows the transcript, ignores other scrolling, and stays compact until near the top", async () => {
    page.path = "/first-chat";
    await act(async () => { root.render(<Harness />); });
    const header = container.querySelector("header")!;
    const row = header.firstElementChild as HTMLElement;
    const transcript = container.querySelector<HTMLElement>('[data-testid="transcript"]')!;
    expect(row.style.height).toBe("3.5rem");

    await act(async () => {
      transcript.scrollTop = 80;
      transcript.querySelector("textarea")!.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
    });
    expect(row.style.height).toBe("3.5rem");
    await act(async () => { transcript.dispatchEvent(new Event("scroll")); });
    expect(row.style.height).toBe("2.5rem");
    expect(header.querySelector('nav [aria-current="location"]')?.textContent).toBe("Chat");
    const more = [...header.querySelectorAll("button")].find((button) => button.textContent === "More")!;
    expect(more.closest('[aria-hidden="true"]')).toBeNull();
    headerCommit.mockClear();
    for (let position = 81; position <= 180; position++) {
      await act(async () => {
        transcript.scrollTop = position;
        transcript.dispatchEvent(new Event("scroll"));
      });
    }
    expect(headerCommit).not.toHaveBeenCalled();

    await act(async () => {
      transcript.scrollTop = 30;
      transcript.dispatchEvent(new Event("scroll"));
    });
    expect(row.style.height).toBe("2.5rem");
    await act(async () => {
      transcript.scrollTop = 0;
      transcript.dispatchEvent(new Event("scroll"));
    });
    expect(row.style.height).toBe("3.5rem");

    const measure = vi.spyOn(header, "getBoundingClientRect").mockReturnValue({ height: 49 } as DOMRect);
    const writeStyle = vi.spyOn(document.body.style, "setProperty");
    const entries = [{ target: header, borderBoxSize: [{ blockSize: 49 }] }] as unknown as ResizeObserverEntry[];
    notifyResize(entries);
    expect(document.body.style.getPropertyValue("--app-header-height")).toBe("49px");
    notifyResize(entries);
    expect(measure).not.toHaveBeenCalled();
    expect(writeStyle).toHaveBeenCalledTimes(1);
  });

  it("honors the disabled setting and returns to window scrolling when chat unmounts", async () => {
    await act(async () => { root.render(<Harness />); });
    const row = container.querySelector("header")!.firstElementChild as HTMLElement;
    const transcript = container.querySelector<HTMLElement>('[data-testid="transcript"]')!;
    await act(async () => {
      transcript.scrollTop = 80;
      transcript.dispatchEvent(new Event("scroll"));
    });
    expect(row.style.height).toBe("2.5rem");
    await act(async () => { root.render(<Harness disabled />); });
    expect(row.style.height).toBe("3.5rem");
    await act(async () => { root.render(<Harness />); });
    expect(row.style.height).toBe("2.5rem");
    await act(async () => { root.render(<Harness chat={false} />); });
    expect(row.style.height).toBe("3.5rem");
    await act(async () => {
      transcript.dispatchEvent(new Event("scroll"));
      vi.stubGlobal("scrollY", 100);
      window.dispatchEvent(new Event("scroll"));
    });
    expect(row.style.height).toBe("1.7rem");
    expect(container.querySelector("header nav")?.hasAttribute("inert")).toBe(true);
  });
});
