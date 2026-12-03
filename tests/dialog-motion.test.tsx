// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import postcss from "postcss";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import postcssConfig from "../postcss.config.mjs";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

it("keeps dialog slide offsets small and vertical when opening and closing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const style = document.head.appendChild(document.createElement("style"));

  try {
    await act(async () => root.render(
      <Dialog defaultOpen>
        <DialogContent aria-describedby={undefined}><DialogTitle>Details</DialogTitle></DialogContent>
      </Dialog>
    ));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const from = resolve("app/globals.css");
    vi.stubEnv("NODE_ENV", "production");
    const plugins = await Promise.all(Object.entries(postcssConfig.plugins).map(async ([name, options]) => {
      const { default: plugin } = await import(name);
      return plugin(options);
    }));
    const css = await postcss(plugins).process(await readFile(from, "utf8"), { from });

    // jsdom cannot parse cascade layers. Keep the compiled animation rules used by this dialog.
    css.root.walkRules(rule => {
      if (rule.nodes.some(node => node.type === "decl" && /^--tw-(enter|exit)-translate-[xy]$/.test(node.prop))) {
        style.sheet!.insertRule(rule.toString(), style.sheet!.cssRules.length);
      }
    });

    for (const [state, animation] of [["open", "enter"], ["closed", "exit"]]) {
      dialog.dataset.state = state;
      const computed = getComputedStyle(dialog);
      expect(computed.animationName).toBe(animation);
      expect(["", "initial", "0", "0px", "0%"]).toContain(computed.getPropertyValue(`--tw-${animation}-translate-x`));
      expect(computed.getPropertyValue(`--tw-${animation}-translate-y`)).toBe("2%");
    }
  } finally {
    await act(async () => root.unmount());
    style.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
