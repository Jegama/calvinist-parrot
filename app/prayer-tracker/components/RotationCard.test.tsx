// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RotationCard } from "./RotationCard";
import type { Rotation } from "../types";
import { trackEngagement } from "@/lib/analytics/engagement-client";

vi.mock("@/lib/analytics/engagement-client", () => ({ trackEngagement: vi.fn(async () => {}) }));
vi.mock("@/components/BibleVerse", () => ({ BibleVerse: () => null }));

it("groups the shared assignments in plan order and keeps focus with the reassigned family", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const search = document.body.appendChild(document.createElement("input"));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const members = [
    { id: "a", displayName: "Ada", role: "OWNER" },
    { id: "b", displayName: "Blair", role: "MEMBER" },
  ];
  const rotation = {
    families: ["Lake", "Hill", "Ford", "West"].map(id => ({
      id, familyName: id, parents: "", children: [], lastPrayedBy: members[1],
      requests: id === "Lake" ? [{ id: "request", familyId: id, requestText: "A safe move" }] : [],
    })),
    personal: [],
  };
  const assign = vi.fn();
  const render = (lake: string, busy = false) => act(async () => root.render(
    <RotationCard session={null} error={null} onStart={vi.fn()} rotation={rotation} members={members}
      familyAssignments={{ Lake: lake, Hill: "b", Ford: "a", West: "skip" }} personalSelections={{}}
      isConfirming={busy} hasSelections onFamilyAssignmentChange={assign}
      onPersonalSelectionChange={vi.fn()} onCancelRotation={vi.fn()} onConfirmRotation={vi.fn()} />
  ));
  const order = () => Array.from(container.querySelectorAll('h4, [role="combobox"]'), node =>
    node.getAttribute("aria-label")?.match(/^Who will pray for (.+)\?$/)?.[1] ?? node.textContent);
  try {
    await render("a");
    expect(order()).toEqual(["Ada", "Lake", "Ford", "Blair", "Hill", "Skip tonight", "West"]);
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Who will pray for Lake?"]')!;
    trigger.focus();
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true })));
    expect(assign).toHaveBeenCalledExactlyOnceWith("Lake", "skip");
    trigger.blur(); // Browsers drop focus when the trigger is disabled during a save.
    await render("a", true);
    expect(trigger.disabled).toBe(true);
    await render("skip");
    expect(order()).toEqual(["Ada", "Ford", "Blair", "Hill", "Skip tonight", "Lake", "West"]);
    expect(document.activeElement).toBe(trigger);

    // A partner reassigns the same family.
    await render("b");
    expect(order()).toEqual(["Ada", "Ford", "Blair", "Lake", "Hill", "Skip tonight", "West"]);
    expect(document.activeElement).toBe(trigger);
    expect(container.textContent?.match(/A safe move/g)).toHaveLength(1);

    // Focus is in the menu portal when the partner moves the family again.
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).not.toBe(trigger);
    trigger.scrollIntoView = vi.fn();
    await render("skip");
    expect(trigger.scrollIntoView).toHaveBeenCalled();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(assign).toHaveBeenCalledTimes(1);

    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })));
    expect(assign).toHaveBeenLastCalledWith("Lake", "a");
    await render("skip", true);
    search.focus();
    await render("a");
    expect(document.activeElement).toBe(search);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    search.remove();
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    vi.unstubAllGlobals();
  }
});

it("observes a prepared rotation when the card becomes visible and confirms that same view", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const onConfirmRotation = vi.fn();
  const flowId = crypto.randomUUID();
  function render(rotation: Rotation | null) {
    return act(async () => root.render(
      <RotationCard session={null} error={null} onStart={vi.fn()} rotation={rotation} members={[]} personalSelections={{}} familyAssignments={{}}
        isConfirming={false} hasSelections={true} onFamilyAssignmentChange={vi.fn()}
        onPersonalSelectionChange={vi.fn()} onCancelRotation={vi.fn()} onConfirmRotation={onConfirmRotation} />
    ));
  }
  try {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await render(null);
    expect(trackEngagement).not.toHaveBeenCalled();
    await render({ flowId, families: [], personal: [] });
    expect(trackEngagement).not.toHaveBeenCalled();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(trackEngagement).toHaveBeenCalledExactlyOnceWith("prayer", "rotation_shown", flowId);
    const confirm = [...container.querySelectorAll("button")].find(button => button.textContent === "Mark as Prayed");
    confirm!.click();
    expect(onConfirmRotation).toHaveBeenCalledExactlyOnceWith(vi.mocked(trackEngagement).mock.results[0].value);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(document, "visibilityState");
    vi.unstubAllGlobals();
  }
});
