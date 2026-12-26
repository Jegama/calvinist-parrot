// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { describe, expect, it } from "vitest";

const stylesheet = parse(readFileSync("app/globals.css", "utf8"));
type RGB = number[];

function palette(selector: string) {
  const colors: Record<string, RGB> = {};
  const style = document.createElement("span").style;
  stylesheet.walkRules(selector, rule => {
    rule.walkDecls(/^--/, declaration => {
      if (!declaration.value.endsWith("%")) return;
      // jsdom parses the comma-separated form of HSL into sRGB channels.
      style.color = "";
      style.color = `hsl(${declaration.value.split(/\s+/).join(",")})`;
      colors[declaration.prop.slice(2)] = style.color.match(/\d+/g)!.map(Number);
    });
  });
  return colors;
}

function over(color: RGB, opacity: number, background: RGB) {
  return color.map((channel, i) => Math.round(channel * opacity + background[i] * (1 - opacity)));
}

function luminance(color: RGB) {
  const [r, g, b] = color.map(channel => channel / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function check(label: string, foreground: RGB, background: RGB, minimum = 4.5) {
  const a = luminance(foreground);
  const b = luminance(background);
  expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), label).toBeGreaterThanOrEqual(minimum);
}

describe.each([":root", ".dark"])("%s theme contrast", selector => {
  const color = palette(selector);
  const roles = ["primary", "accent", "success", "info", "destructive", "warning"];

  it("keeps navigation legible on the header and the current tab", () => {
    check("navigation", color["header-foreground"], color.header);
    check("current tab", color["header-foreground"], color["header-active"]);
    check("tab edge", over(color["header-foreground"], 0.5, color["header-active"]), color.header, 3);
  });

  it.each(["background", "card", "muted", "popover", "input-bg", "sidebar-background"])(
    "keeps ordinary text, controls and keyboard focus visible on %s", surface => {
      for (const ink of ["foreground", "muted-foreground", ...roles]) {
        check(ink, color[ink], color[surface]);
      }
      for (const edge of ["input", "ring"]) {
        check(edge, color[edge], color[surface], 3);
      }
    },
  );

  it.each(roles)("keeps %s readable as a label, badge and filled action", role => {
    const tone = color[role];
    const label = color[role + "-foreground"];
    check("filled", label, tone);
    for (const surface of ["background", "card"]) {
      const base = color[surface];
      check("hovered action", label, over(tone, 0.9, base));
      check("tinted label", tone, over(tone, 0.2, base));
      check("status badge", color.foreground, over(tone, 0.15, base));
      check("field edge in tinted panel", color.input, over(tone, 0.15, base), 3);
    }
  });

  it("keeps field focus and muted actions distinct on the form surfaces", () => {
    for (const surface of ["background", "card", "input-bg"]) {
      const base = color[surface];
      for (const [role, opacity] of [["primary", 0.15], ["destructive", 0.2]] as const) {
        check(role + " focus against halo", color[role], over(color[role], opacity, base), 3);
      }
      check("disabled action label", color["muted-foreground"], over(color.primary, 0.1, base));
    }
  });

  it("keeps the age bracket readable on both child tab states", () => {
    const selected = color["primary-foreground"];
    check("selected", selected, over(selected, 0.15, color.primary));
    check("unselected", color.accent, over(color.accent, 0.1, color.card));
  });

  it("distinguishes the active conversation and its menu action when focused", () => {
    check("sidebar focus", color["sidebar-ring"], color["sidebar-background"], 3);
    check("active focus", color["sidebar-ring"], color["sidebar-accent"], 3);
    check("active text", color["sidebar-accent-foreground"], color["sidebar-accent"]);
  });
});
