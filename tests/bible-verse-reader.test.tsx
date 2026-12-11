// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BibleVerse } from "@/components/BibleVerse";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    chapter: {
      content: [1, 2, 3, 4, 5].map(number => ({
        type: "verse", number, content: [`Verse ${number} text`],
      })),
    },
  })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it.each([
  ["Romans 5:2–4", [2, 3, 4]],
  ["Romans 5:2,4", [2, 4]],
] as const)("opens %s in the passage reader and restores focus on Escape", async (reference, numbers) => {
  await act(async () => root.render(<BibleVerse reference={reference} />));
  const trigger = container.querySelector("button")!;
  await act(async () => { trigger.focus(); trigger.click(); });

  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.querySelector("h2")?.textContent).toBe(reference);
  const paragraphs = dialog.querySelectorAll('[role="region"] p');
  expect(Array.from(paragraphs, p => p.textContent)).toEqual(numbers.map(n => `${n}: Verse ${n} text`));

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("opens a single verse in the anchored popover", async () => {
  await act(async () => root.render(<BibleVerse reference="Romans 5:3" />));
  await act(async () => container.querySelector("button")!.click());
  const preview = document.querySelector('[data-radix-popper-content-wrapper] [role="dialog"]');
  expect(preview?.getAttribute("aria-label")).toBe("Romans 5:3");
  expect(preview?.textContent).toBe("3: Verse 3 text");
});
