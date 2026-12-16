// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ChurchListItem } from "@/types/church";
import { ChurchMapInner } from "./components/church-map-inner";

const church: ChurchListItem = {
  id: "a/b?c", name: "Harbor Chapel", website: "https://harbor.example",
  city: "Harbor", state: "North", latitude: 40, longitude: -98,
  confessionAdopted: false, status: null, coverageRatio: null, badges: [],
  serviceTimes: [], denomination: { label: null, confidence: null, signals: [] },
};

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("links a keyboard-opened marker by name and sends only plain clicks to the detail dialog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onSelect = vi.fn();
  try {
    await act(async () => root.render(
      <ChurchMapInner churches={[church]} onSelect={onSelect} showingResults={false} />
    ));
    const marker = host.querySelector<HTMLImageElement>(".leaflet-marker-icon")!;
    expect(marker.alt).toContain(church.name);
    marker.focus();
    await act(async () => {
      marker.dispatchEvent(new KeyboardEvent("keypress", { key: "Enter", keyCode: 13, bubbles: true }));
    });
    const link = host.querySelector<HTMLAnchorElement>(".leaflet-popup-content a")!;
    expect(link.getAttribute("href")).toBe("/church-finder?church=a%2Fb%3Fc");
    expect(link.textContent).toContain(church.name);
    expect(link.textContent).toContain("View details");
    await vi.waitFor(() => expect(document.activeElement === link).toBe(true));
    for (const options of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, {}]) {
      // Record native behavior before blocking jsdom navigation.
      let handled = false;
      const observe = (event: MouseEvent) => {
        handled = event.defaultPrevented;
        event.preventDefault();
      };
      document.addEventListener("click", observe, { once: true });
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...options }));
      expect(handled).toBe(Object.keys(options).length === 0);
    }
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(church, link);
  } finally {
    await act(async () => root.unmount());
  }
});
