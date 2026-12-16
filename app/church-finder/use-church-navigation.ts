import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";

type Origin = {
  kind: "directory" | "discovery";
  trigger: HTMLElement;
  entry: string;
  scrollY: number;
  wasVisible: boolean;
};

function inView(target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  const header = parseFloat(getComputedStyle(document.body).getPropertyValue("--app-header-height")) || 0;
  return rect.bottom > header && rect.top < window.innerHeight;
}

function changeDetail(id: string | null, entry?: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("church", id);
  else url.searchParams.delete("church");

  // Preserve this visit's engagement ID. Next adds its own router state to
  // native navigations and ignores changes marked as internal updates.
  const state = { ...window.history.state };
  delete state.__NA;
  delete state._N;
  delete state.churchListEntry;
  if (entry) window.history.pushState({ ...state, churchListEntry: entry }, "", url);
  else window.history.replaceState(state, "", url);
}

export function useChurchNavigation(
  directory: RefObject<HTMLElement | null>,
  addTrigger: RefObject<HTMLButtonElement | null>,
) {
  const selectedChurchId = useSearchParams().get("church");
  const [explicitSelection, setExplicitSelection] = useState<string | null>(null);
  const origin = useRef<Origin | null>(null);
  const returning = useRef(false);

  useEffect(() => {
    const onTraversal = () => {
      returning.current = false;
      setExplicitSelection(null);
    };
    window.addEventListener("popstate", onTraversal);
    return () => window.removeEventListener("popstate", onTraversal);
  }, []);

  const openChurch = (id: string, kind: Origin["kind"], trigger: HTMLElement) => {
    if (returning.current || new URLSearchParams(window.location.search).get("church")) return;
    const entry = crypto.randomUUID();
    origin.current = { kind, trigger, entry, scrollY: window.scrollY, wasVisible: inView(trigger) };
    changeDetail(id, entry);
    setExplicitSelection(id);
  };

  const closeDetail = useCallback(() => {
    if (returning.current || !new URLSearchParams(window.location.search).get("church")) return;
    const source = origin.current;
    // Only traverse the entry we pushed in this mounted directory. A copied
    // or reloaded link has no known list entry behind it.
    if (source && window.history.state?.churchListEntry === source.entry) {
      returning.current = true;
      window.history.back();
    } else {
      changeDetail(null);
      setExplicitSelection(null);
    }
  }, []);

  function restoreFocus(event: Event) {
    const source = origin.current;
    if (!source) return;
    event.preventDefault();
    if (new URLSearchParams(window.location.search).get("church")) return;
    if (source.kind === "directory") {
      if (source.trigger.isConnected) {
        window.scrollTo({ top: source.scrollY, behavior: "instant" });
        source.trigger.focus({ preventScroll: true });
        // A dialog can span a rotation or a switch to a single-column grid.
        if (source.wasVisible && !inView(source.trigger)) {
          source.trigger.scrollIntoView({ block: "center", behavior: "instant" });
        }
      }
      if (document.activeElement !== source.trigger) directory.current?.focus();
    } else {
      source.trigger.focus();
      // The selected result may have been dismissed or the panel collapsed.
      if (document.activeElement !== source.trigger) addTrigger.current?.focus();
    }
  }

  return {
    selectedChurchId, explicitSelection, closeDetail, restoreFocus,
    openListing: (church: { id: string }, trigger: HTMLElement) => openChurch(church.id, "directory", trigger),
    openDiscoveredChurch: (id: string, trigger: HTMLButtonElement) => openChurch(id, "discovery", trigger),
  };
}
