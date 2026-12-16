// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { MarkdownWithBibleVerses } from "../MarkdownWithBibleVerses";

function renderMarkdown(content: string) {
  const html = renderToStaticMarkup(<MarkdownWithBibleVerses content={content} />);
  return new DOMParser().parseFromString(html, "text/html");
}

afterEach(() => vi.unstubAllGlobals());

it("wraps the MCP endpoint and the Knockout Rules identifier in place, keeping the tables independently readable", () => {
  const docs = renderMarkdown(readFileSync("content/pages/documentation-parrot-chat/overview.md", "utf8"));
  const endpoint = Array.from(docs.querySelectorAll("code")).find(el => el.textContent === "https://www.calvinistparrot.com/api/mcp/claude");
  expect(endpoint?.classList.contains("wrap-anywhere")).toBe(true);
  expect(endpoint?.closest("pre")).toBeNull();
  expect(docs.querySelector('a[href="/connect"]')?.getAttribute("target")).toBeNull();
  const checks = docs.querySelector("table")!.parentElement!;
  expect(checks.getAttribute("aria-label")).toContain("Action and expected result");
  expect(checks.tabIndex).toBe(0);

  const framework = renderMarkdown(readFileSync("content/pages/llm-evaluation-dashboard/evaluation-framework.md", "utf8"));
  const knockout = Array.from(framework.querySelectorAll("li")).find(el =>
    el.textContent?.includes("Interfaith_Sensitivity.Respect_and_Handling_Objections")
  );
  expect(knockout?.classList.contains("wrap-anywhere")).toBe(true);
  const tables = Array.from(framework.querySelectorAll("table"));
  expect(tables.length).toBeGreaterThan(1);
  const labels = tables.map(table => table.parentElement!.getAttribute("aria-label"));
  expect(new Set(labels).size).toBe(tables.length);
});

it("preserves complete fenced and plain code with one pre per independently focusable region", () => {
  const example = "  const longExample = '" + "m".repeat(200) + "';";
  const doc = renderMarkdown(["```js", example, "```", "", "```", "    plain text", "```"].join("\n"));
  expect(doc.querySelectorAll("pre")).toHaveLength(2);
  const [first, second] = Array.from(doc.querySelectorAll('[role="region"][tabindex="0"]'));
  expect(first.getAttribute("aria-label")).toBe("js code example");
  expect(first.querySelector("pre > code.language-js")?.textContent).toBe(example + "\n");
  expect(second.getAttribute("aria-label")).toBe("Code example");
  expect(second.querySelector("pre > code")?.textContent).toBe("    plain text\n");
});

it("keeps native local links in-tab and preserves external link protections and footnote targets", () => {
  const doc = renderMarkdown([
    "[App](/about) [Relative](../guide) [Fragment](#read) [Site](https://www.calvinistparrot.com/devotional)",
    "[Web](https://outside.example/a?q=1) [Protocol-relative](//outside.example) [Lookalike](https://www.calvinistparrot.com.example/)",
    "Note[^1].", "", "[^1]: Reference.",
  ].join("\n"));
  const links = Array.from(doc.querySelectorAll("a"));
  for (const link of links.slice(0, 4)) expect(link.target).toBe("");
  for (const link of links.slice(4, 7)) {
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
  }
  expect(links[4].getAttribute("href")).toBe("https://outside.example/a?q=1");
  const footnote = doc.querySelector<HTMLAnchorElement>("sup a")!;
  expect(footnote.target).toBe("");
  expect(doc.getElementById(footnote.hash.slice(1))?.textContent).toContain("Reference.");
  expect(doc.querySelector(".footnotes a")?.getAttribute("href")).toBe("#" + footnote.id);
});

it("does not let ordinary fragment links replace a shared transcript's secret", () => {
  const html = renderToStaticMarkup(
    <MarkdownWithBibleVerses sharedMessageIndex={2}
      content={"[See section](#section) [Citation](https://outside.example)[^1]\n\n[^1]: Note."} />
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.body.textContent).toContain("See section");
  expect(doc.querySelector('a[href^="#"]')).toBeNull();
  expect(doc.querySelector("a")?.target).toBe("_blank");
  expect(doc.querySelector("sup button")?.id).toMatch(/^shared-message-2-/);
});

it("adapts to the current origin and only adds a keyboard stop when the example overflows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let measure: () => void;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { measure = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const content = "[Local](" + window.location.origin + "/about)\n\n    example";
  try {
    await act(async () => root.render(<MarkdownWithBibleVerses content={content} />));
    expect(host.querySelector("a")?.target).toBe("");
    const region = host.querySelector("pre")!;
    expect(observe).toHaveBeenCalledWith(region);
    expect(observe).toHaveBeenCalledWith(region.firstElementChild);
    await act(async () => measure());
    expect(region.hasAttribute("tabindex")).toBe(false);
    Object.defineProperty(region, "scrollWidth", { value: 400 });
    await act(async () => measure());
    expect(region.tabIndex).toBe(0);
    expect(region.getAttribute("aria-label")).toBe("Code example");
  } finally {
    await act(async () => root.unmount());
  }
  expect(disconnect).toHaveBeenCalledOnce();
});
