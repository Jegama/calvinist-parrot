// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChurchNavigation } from "./use-church-navigation";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

let root: Root;
let host: HTMLElement;
let navigation: ReturnType<typeof useChurchNavigation>;

function Directory() {
  const directory = useRef<HTMLElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const current = useChurchNavigation(directory, add);
  useLayoutEffect(() => {
    navigation = current;
  }, [current]);
  return (
    <>
      <section ref={directory} tabIndex={-1}>
        <a href="?church=52">Chapel 52</a>
        <button>More badges</button>
      </section>
      <button ref={add} id="add">Add a church</button>
      <div><button>View church</button></div>
    </>
  );
}

const link = () => host.querySelector("a")!;
const badge = () => host.querySelector("button")!;
const recovered = () => host.querySelector<HTMLButtonElement>("main > div > button")!;

async function traverse(action: () => void) {
  await act(async () => {
    const traversed = new Promise(resolve => window.addEventListener("popstate", resolve, { once: true }));
    action();
    await traversed;
    // Next refreshes useSearchParams on traversal.
    root.render(<Directory />);
  });
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "scrollY", "get").mockReturnValue(2345);
  window.history.replaceState({ __NA: true, engagementView: { id: "visit" }, example: 75 }, "", "/church-finder?source=guide#directory");
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
  await act(async () => root.render(<Directory />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["title", "badges"])("keeps a single history step and restores the %s trigger across Back and Forward", async origin => {
  const trigger = origin === "title" ? link() : badge();
  const before = window.location.href;
  const push = vi.spyOn(history, "pushState");
  const back = vi.spyOn(history, "back");
  await act(async () => {
    navigation.openListing({ id: "52" }, trigger);
    navigation.openListing({ id: "52" }, trigger);
  });
  expect(push).toHaveBeenCalledOnce();
  expect(history.state).toMatchObject({ engagementView: { id: "visit" }, example: 75 });
  expect(history.state.__NA).toBeUndefined();
  expect(window.location.href).toContain("?source=guide&church=52#directory");
  expect(navigation.explicitSelection).toBe("52");

  await traverse(() => history.back());
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(trigger);
  expect(window.scrollTo).toHaveBeenCalledWith({ top: 2345, behavior: "instant" });
  expect(window.location.href).toBe(before);
  expect(navigation.explicitSelection).toBeNull();

  await traverse(() => history.forward());
  expect(navigation.selectedChurchId).toBe("52");
  await traverse(() => {
    navigation.closeDetail();
    navigation.closeDetail();
  });
  expect(back).toHaveBeenCalledTimes(2);
  expect(window.location.href).toBe(before);
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(trigger);
});

it("closes reloaded links in place and gives a subsequent city result its own step", async () => {
  const back = vi.spyOn(history, "back");
  await act(async () => navigation.openListing({ id: "52" }, link()));
  await act(async () => root.render(null));
  await act(async () => root.render(<Directory />));
  expect(navigation.selectedChurchId).toBe("52");
  expect(navigation.explicitSelection).toBeNull();
  await act(async () => navigation.closeDetail());
  expect(window.location.search).toBe("?source=guide");
  expect(history.state.churchListEntry).toBeUndefined();
  expect(back).not.toHaveBeenCalled();
  await act(async () => navigation.openDiscoveredChurch("54", recovered()));
  expect(navigation.selectedChurchId).toBe("54");
  await traverse(navigation.closeDetail);
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(recovered());
  expect(back).toHaveBeenCalledOnce();
});

it("falls back to the directory after the selected church disappears", async () => {
  await act(async () => navigation.openListing({ id: "52" }, link()));
  await traverse(navigation.closeDetail);
  link().remove();
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(host.querySelector("section"));
});

it("reveals a previously visible title that moved offscreen after a layout change", async () => {
  const title = link();
  const bounds = vi.spyOn(title, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 320, 200, 44));
  title.scrollIntoView = vi.fn();
  await act(async () => navigation.openListing({ id: "52" }, title));
  bounds.mockReturnValue(new DOMRect(10, 2100, 200, 44));
  await traverse(navigation.closeDetail);
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(title);
  expect(title.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "instant" });
});

it("returns to Add a church if the discovery panel closed before Forward", async () => {
  await act(async () => navigation.openDiscoveredChurch("54", recovered()));
  await traverse(() => history.back());
  recovered().remove();
  await traverse(() => history.forward());
  await traverse(navigation.closeDetail);
  navigation.restoreFocus(new Event("close"));
  expect(document.activeElement).toBe(host.querySelector("#add"));
});
