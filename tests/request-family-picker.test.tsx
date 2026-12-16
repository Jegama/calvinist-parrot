// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RequestFamilyPicker } from "@/app/prayer-tracker/components/RequestFamilyPicker";
import type { Family } from "@/app/prayer-tracker/types";

it("keeps an archived link until the user chooses an active match by ID", async () => {
  const families: Family[] = [
    { id: "z", familyName: "Zeller", categoryTag: "Friends" },
    { id: "b1", familyName: "Brown", categoryTag: "Friends" },
    { id: "a", familyName: "adams", categoryTag: "Friends" },
    { id: "b2", familyName: "Brown", categoryTag: null },
    { id: "old", familyName: "Old Brown", categoryTag: "Friends", archivedAt: "2026-01-01" },
    { id: "tag", familyName: "Other Brown", categoryTag: "Archived" },
  ].map((family) => ({ ...family, parents: "", children: [] }));
  families[0].children = ["Toby"];
  families[4].parents = "Toby";
  const onChange = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const options = () => Array.from(document.querySelectorAll('[role="option"]'), (option) => option.textContent);
  try {
    await act(async () => root.render(<RequestFamilyPicker families={families} value="old" onValueChange={onChange} />));
    const trigger = container.querySelector("button")!;
    expect(trigger.textContent).toBe("Old Brown (archived)");
    await act(async () => trigger.click());
    const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(search.labels?.[0].textContent).toBe("Search families, parents or children");
    expect(options()).toEqual(["Our Family", "adams", "Brown · Friends", "Zeller", "Brown · Uncategorized"]);
    const changeSearch = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await changeSearch("tob");
    expect(options()).toEqual(["Zeller"]);
    await changeSearch("old brown");
    expect(options()).toEqual([]);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("No matching families");
    const clear = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Clear search")!;
    await act(async () => clear.click());
    expect(options()).toEqual(["Our Family", "adams", "Brown · Friends", "Zeller", "Brown · Uncategorized"]);
    await changeSearch("ROw");
    expect(options()).toEqual(["Brown · Friends", "Brown · Uncategorized"]);
    const uncategorized = document.querySelector<HTMLElement>('[role="group"][aria-label="Uncategorized"] [role="option"]')!;
    uncategorized.scrollIntoView = vi.fn();
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect(search.getAttribute("aria-activedescendant")).toBe(uncategorized.id);
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onChange.mock.calls).toEqual([["b2"]]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("distinguishes duplicate names from active cards and the household even after narrowing the search", async () => {
  const families = [
    { id: "first", familyName: "Rowan", parents: "Ann and Rob", children: [], categoryTag: "Friends" },
    { id: "second", familyName: "Rowan", parents: "Ari and Kim", children: [], categoryTag: "Friends" },
    { id: "third", familyName: "Our Family", parents: "", children: ["Sam"] },
    { id: "other", familyName: "Ellis", parents: "Jules", children: [] },
    { id: "old", familyName: "Ellis", parents: "Alex", children: [], categoryTag: "Archived" },
  ];
  const onChange = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const show = async (value: string) => {
    await act(async () => root.render(<RequestFamilyPicker families={families} value={value} onValueChange={onChange} />));
    return container.querySelector("button")!;
  };
  const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  try {
    const trigger = await show("first");
    expect(trigger.textContent).toBe("Rowan · Ann and Rob");
    expect(trigger.getAttribute("aria-label")).toBe("Link to family: Rowan · Ann and Rob");
    await act(async () => trigger.click());
    expect(options().map(option => option.textContent)).toEqual([
      "Our Family · Your household", "Rowan · Ann and Rob", "Rowan · Ari and Kim", "Ellis", "Our Family · Sam",
    ]);
    const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Kim");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(options().map(option => option.textContent)).toEqual(["Rowan · Ari and Kim"]);
    await act(async () => options()[0].click());
    expect(onChange.mock.calls).toEqual([["second"]]);
    expect((await show("second")).textContent).toBe("Rowan · Ari and Kim");
    expect((await show("household")).textContent).toBe("Our Family · Your household");
    expect((await show("third")).textContent).toBe("Our Family · Sam");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
