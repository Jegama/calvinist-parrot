// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BibleVerse } from "@/components/BibleVerse";
import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";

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

it("uses the matched text and offset in Markdown, skipping existing links and code", async () => {
  const content = [
    "NotPsalm 23:4. Read Psalm 23:4, see **1 Peter 3:15** and *Song of Songs 2:1*.",
    "Meeting 12:30. John 3:16–4:2. John 3:16,18–4:2. [**John 3:16**](/study) and [Mark 1:1][note]. `Luke 1:1`",
    "```\nActs 1:1\n```",
    "[note]: /note",
  ].join("\n\n");
  await act(async () => root.render(<MarkdownWithBibleVerses content={content} />));
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.map(button => button.textContent)).toEqual(["Psalm 23:4", "1 Peter 3:15", "Song of Songs 2:1"]);
  expect(buttons[0].previousSibling?.textContent).toBe("NotPsalm 23:4. Read ");
  expect(buttons[0].nextSibling?.textContent).toBe(", see ");
  expect(container.querySelector("a button, code button")).toBeNull();
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(
    ["PSA/23", "1PE/3", "SNG/2"].map(path => `https://bible.helloao.org/api/BSB/${path}.json`),
  );
});

it.each([
  ["Psalm 24:1", "PSA/24", () => new Response(null, { status: 503 })],
  ["Psalm 25:1", "PSA/25", () => new Response("invalid JSON")],
  ["1 Cor 1:1-2", "1CO/1", () => Response.json({})],
  ["1 Cor 2:1", "1CO/2", () => Response.json({ chapter: { content: [{ type: "verse", number: 1 }] } })],
] as const)("retries a failed %s lookup and returns focus on Escape", async (reference, path, failure) => {
  vi.mocked(fetch).mockResolvedValueOnce(failure());
  await act(async () => root.render(<MarkdownWithBibleVerses content={`Read ${reference}.`} />));
  const trigger = container.querySelector("button")!;
  expect(trigger.textContent).toBe(reference);
  await act(async () => { trigger.focus(); trigger.click(); });
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain(`We couldn’t load ${reference}.`);
  expect(fetch).toHaveBeenCalledTimes(1);
  const retry = Array.from(dialog.querySelectorAll("button")).find(button => button.textContent === "Try again")!;
  await act(async () => { retry.focus(); retry.click(); });
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(
    Array(2).fill(`https://bible.helloao.org/api/BSB/${path}.json`),
  );
  expect(dialog.textContent).toContain("Verse 1 text");
  expect(dialog.contains(document.activeElement)).toBe(true);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("keeps a missing verse distinct from a failed chapter lookup in shared Markdown", async () => {
  await act(async () => root.render(<MarkdownWithBibleVerses sharedMessageIndex={0} content="Read Psalm 26:42." />));
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => container.querySelector("button")!.click());
  expect(fetch).toHaveBeenCalledTimes(1);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toBe("Verse not found");
  expect(dialog.querySelector("button")).toBeNull();
});
