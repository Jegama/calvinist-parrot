"use client";

import { useCallback, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChurchFilters } from "../api";

export const DEFAULT_STATUS = "exclude_red_flag_and_limited";
export const statusLabels: Record<NonNullable<ChurchFilters["status"]>, string> = {
  [DEFAULT_STATUS]: "Default view",
  historic_reformed: "Historic Reformed (Confessional)",
  recommended: "Recommended",
  biblically_sound_with_differences: "Biblically Sound with Differences",
  limited_information: "Limited Information",
  not_endorsed: "Not Endorsed",
};

export type DirectoryFilterControls = {
  filters: ChurchFilters;
  onFiltersChange: (next: ChurchFilters | ((prev: ChurchFilters) => ChurchFilters)) => void;
  onReset: () => void;
};

export function DirectorySummary({ filters, count, onFiltersChange, onReset }: DirectoryFilterControls & { count: number | undefined }) {
  const summary = useRef<HTMLElement>(null);
  const status = filters.status ?? DEFAULT_STATUS;
  const active = [
    ["city", filters.city],
    ["state", filters.state],
    ["denomination", filters.denomination],
    ["status", status === DEFAULT_STATUS ? null : statusLabels[status]],
  ] as const;
  const chips = active.filter(([, value]) => value);

  // A refresh can replace this reset with the one inside the empty results.
  const keepFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) summary.current?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <section ref={summary} aria-label="Directory filters" tabIndex={-1} className="space-y-2 rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <p className="font-serif text-xl font-semibold tabular-nums" aria-live="polite" aria-atomic="true">
          {count !== undefined && `${count} ${count === 1 ? "church" : "churches"}`}
        </p>
        {chips.length > 0 && count !== 0 && (
          <Button ref={keepFocus} type="button" variant="outline" className="min-h-11" onClick={onReset}>
            Reset filters
          </Button>
        )}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map(([key, value]) => (
            <Button
              key={key}
              type="button"
              variant="outline"
              aria-label={`Remove ${key} filter, ${value}`}
              className="h-auto min-h-11 max-w-full rounded-full px-3 text-left whitespace-normal"
              onClick={event => {
                const button = event.currentTarget;
                const adjacent = button.nextElementSibling ?? button.previousElementSibling;
                (adjacent instanceof HTMLElement ? adjacent : summary.current)?.focus({ preventScroll: true });
                onFiltersChange(previous => ({ ...previous, page: 1, [key]: key === "status" ? DEFAULT_STATUS : null }));
              }}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
              <X aria-hidden="true" />
            </Button>
          ))}
        </div>
      )}
      <p className="text-sm text-foreground/80">
        {chips.length > 0 && "Reset clears your filters. "}
        The default view includes unevaluated churches and hides Limited Information and Not Endorsed.
      </p>
    </section>
  );
}
