// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FamilySection } from "@/app/prayer-tracker/components/FamilySection";
import { FamilySheet } from "@/app/prayer-tracker/components/FamilySheet";
import { useFamilyManager } from "@/app/prayer-tracker/hooks/use-family-manager";
import type { AppwriteUser, Family } from "@/app/prayer-tracker/types";
import { filterFamiliesByName } from "@/app/prayer-tracker/utils";

it("matches either parent or each child only once within the selected category and archive state", () => {
  const families: Family[] = [
    { id: "a", familyName: "Reed", parents: "Evan and Mary   Ann", children: ["Eva", "Jo  Ellen"], categoryTag: "Church" },
    { id: "b", familyName: "Adams", parents: "Evan", children: [], categoryTag: "Church" },
    { id: "c", familyName: "Cruz", parents: "", children: ["Eva"], categoryTag: "School" },
    { id: "d", familyName: "Drew", parents: "Evan", children: [], categoryTag: "Church", archivedAt: "2026-01-01" },
    { id: "e", familyName: "Even", parents: "", children: ["Eva"], categoryTag: "Archived" },
    { id: "f", familyName: "Flynn" } as Family,
  ];
  const matches = (query: string, category?: string) =>
    filterFamiliesByName(families, query, category).map(family => family.id);
  expect(matches("  evA  ")).toEqual(["b", "c", "a"]);
  expect(matches("evA", "Church")).toEqual(["b", "a"]);
  expect(matches("EvA", "Archived")).toEqual(["d", "e"]);
  expect(matches("  Ary      aNN  ", "Church")).toEqual(["a"]);
  expect(matches("JO ell", "Church")).toEqual(["a"]);
  expect(matches("eva jo")).toEqual([]);
  expect(matches("eed", "School")).toEqual([]);
  expect(matches("lynn")).toEqual(["f"]);
});

it("distinguishes a tag called none, requires a replacement when it disappears and keeps old cards editable", async () => {
  const archived = { id: "old", familyName: "Reed", categoryTag: "none", archivedAt: "2026-01-01T00:00:00.000Z", parents: "", children: [] };
  const active = { ...archived, id: "current", archivedAt: null };
  const legacy = { ...archived, id: "legacy", familyName: "Fox", categoryTag: "Archived" };
  const updates: unknown[] = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (_path: string, options: RequestInit) => {
    updates.push(JSON.parse(String(options.body)));
    return Response.json({});
  });
  function Editor({ families }: { families: Family[] }) {
    const manager = useFamilyManager({ user: { $id: "viewer" } as AppwriteUser, families, refreshLists: async () => true });
    return <>
      <button onClick={() => manager.openFamilySheet(families[0])}>Edit</button>
      <FamilySheet
        name={families[0].familyName}
        requestCount={0}
        isOpen={manager.isFamilySheetOpen}
        categories={manager.categories}
        sheetState={manager.familySheet}
        isLoading={manager.familySheetLoading}
        error={manager.familySheetError}
        onOpenChange={open => { if (!open) manager.closeFamilySheet(); }}
        onUpdate={manager.handleFamilySheetChange}
        onSave={manager.saveFamilySheet}
        onArchive={manager.archiveFamily}
        onRestore={manager.restoreFamily}
        onDelete={() => {}}
      />
    </>;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const button = (text: string) => [...document.querySelectorAll("button")].find(button => button.textContent === text)!;
  const click = async (text: string) => act(async () => button(text).click());
  try {
    await act(async () => root.render(<Editor families={[archived, active]} />));
    await click("Edit");
    expect(document.body.textContent).toContain("Restore Reed to none?");
    await click("Restore family");
    expect(updates).toEqual([{
      unarchive: true, restoreCategory: "none", expected: { archivedAt: archived.archivedAt, categoryTag: "none" },
    }]);
    await click("Edit");
    await act(async () => root.render(<Editor families={[archived]} />));
    expect(document.body.textContent).toContain("Choose a category for Reed");
    expect(button("Restore family").disabled).toBe(true);
    await click("Cancel");
    await act(async () => root.render(<Editor families={[legacy]} />));
    await click("Edit");
    expect(button("Restore family").disabled).toBe(true);
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Parents"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Taylor");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Save changes");
    expect(updates[1]).toEqual({ parents: "Taylor", expected: { parents: "" } });

    await act(async () => root.render(<Editor families={[active]} />));
    await click("Edit");
    await act(async () => root.render(<Editor families={[{ ...active, archivedAt: archived.archivedAt }]} />));
    expect(document.querySelector('[aria-label="Family category"]')?.textContent).toBe("none");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

function Directory({ families }: { families: Family[] }) {
  const manager = useFamilyManager({ user: null, families, refreshLists: async () => true });
  return <>
    <button onClick={() => manager.setCategoryFilter("School")}>Filter School</button>
    <FamilySection
      {...manager}
      onNewFamilyChange={manager.handleNewFamilyChange}
      onCreateFamily={manager.createFamily}
      onCategoryFilterChange={manager.setCategoryFilter}
      onFamilySearchChange={manager.setFamilySearch}
      onEditFamily={manager.openFamilySheet}
      onViewFamilyDetail={() => {}}
      onAddRequest={() => {}}
    />
  </>;
}

it("keeps the new visible card on resize immediately after paging or filtering without a scroll event", async () => {
  const families = Array.from({ length: 20 }, (_, i) => ({
    id: String(i), familyName: `Family ${i + 10}`, parents: i < 10 ? "Alex" : "Bea", children: [],
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("innerWidth", 360);
  const scrollBy = vi.fn();
  vi.stubGlobal("scrollBy", scrollBy);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Directory families={families} />));
    const grid = container.querySelector("h4")!.closest(".grid")!;
    // Scrolled 250px into 100px rows, so card 3 is at -50px in one column.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const index = Array.from(grid.children).indexOf(this);
      const row = Math.floor(Math.max(0, index) / (window.innerWidth < 768 ? 1 : 2));
      return new DOMRect(0, row * 100 - 250, 300, 100);
    });
    window.dispatchEvent(new Event("scroll"));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Go to next page"]')!.click());
    expect(grid.querySelector("h4")?.textContent).toBe("Family 20");
    vi.stubGlobal("innerWidth", 768);
    window.dispatchEvent(new Event("resize"));
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ top: -100 }));

    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Alex");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(grid.querySelector("h4")?.textContent).toBe("Family 10");
    vi.stubGlobal("innerWidth", 360);
    window.dispatchEvent(new Event("resize"));
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ top: 200 }));

    // The shrinking header can still scroll the background after dialog focus
    // has moved away from the second-column card the user just opened.
    vi.stubGlobal("innerWidth", 768);
    window.dispatchEvent(new Event("resize"));
    grid.querySelector<HTMLButtonElement>('#family-title-7')!.click();
    const dialog = container.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    const heading = dialog.appendChild(document.createElement("h2"));
    heading.tabIndex = -1;
    heading.focus();
    window.dispatchEvent(new Event("scroll"));
    vi.stubGlobal("innerWidth", 360);
    window.dispatchEvent(new Event("resize"));
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ top: 400 }));
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("searches all directory pages and returns to page one when the query changes", async () => {
  const families: Family[] = Array.from({ length: 26 }, (_, i) => ({
    id: String(i),
    familyName: `Family ${String(i + 1).padStart(2, "0")}`,
    parents: "",
    children: i === 25 ? ["Taylor"] : [],
    categoryTag: "Neighbors",
  }));
  families.push({ ...families[20], id: "archived", familyName: "Family 21 archived", archivedAt: "2026-01-01" });

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const displayedFamilies = () => Array.from(container.querySelectorAll("h4"), (heading) => heading.textContent);
  try {
    await act(async () => root.render(<Directory families={families} />));
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(search.labels?.[0].textContent).toBe("Search families, parents or children");
    expect(search.placeholder).toBe("Search by name");
    const changeSearch = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    expect(displayedFamilies()).toHaveLength(10);
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain("No matching families");
    expect(container.querySelector('[aria-label="Filter by category"]')?.textContent).toBe("School");
    const clearFilter = [...container.querySelectorAll("button")].find(button => button.textContent === "Clear filter")!;
    await act(async () => clearFilter.click());
    expect(displayedFamilies()).toHaveLength(10);
    expect(document.activeElement).toBe(search);
    expect(container.querySelector('input[placeholder="Family name"]')).toBeNull();
    const add = [...container.querySelectorAll("button")].find(button => button.textContent === "Add a family")!;
    await act(async () => add.click());
    expect(search.compareDocumentPosition(container.querySelector('input[placeholder="Family name"]')!))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(displayedFamilies()).not.toContain("Family 21");
    await changeSearch("ILY 21");
    expect(displayedFamilies()).toEqual(["Family 21"]);

    await changeSearch("");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Go to last page"]')!.click());
    expect(container.textContent).toContain("Page 3 / 3");
    await changeSearch("tayl");
    expect(displayedFamilies()).toEqual(["Family 26"]);
    await changeSearch("unknown");
    expect(container.textContent).toContain("No matching families");
    const clear = [...container.querySelectorAll("button")].find(button => button.textContent === "Clear search")!;
    await act(async () => clear.click());
    expect(search.value).toBe("");
    expect(document.activeElement).toBe(search);
    expect(container.textContent).toContain("Page 1 / 3");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Go to last page"]')!.click());
    await changeSearch("FAMILY");
    expect(container.textContent).toContain("Page 1 / 3");
    expect(displayedFamilies()[0]).toBe("Family 01");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
