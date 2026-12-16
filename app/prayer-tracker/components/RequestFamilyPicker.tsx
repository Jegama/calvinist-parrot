"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Family } from "../types";
import { filterFamiliesByName, isFamilyArchived } from "../utils";

const household = { id: "household", familyName: "Our Family" };
type FamilyOption = Pick<Family, "id" | "familyName">;

// Derive names before filtering so the chosen card stays recognizable when
// searching for a parent narrows two same-name options to only one.
function duplicateLabels(families: Family[]) {
  const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const byName = new Map<string, Family[]>();
  for (const family of families) {
    if (isFamilyArchived(family)) continue;
    const name = normalize(family.familyName);
    const group = byName.get(name);
    if (group) group.push(family);
    else byName.set(name, [family]);
  }
  const labels = new Map<string, string>();
  for (const [name, group] of byName) {
    const matchesHousehold = name === normalize(household.familyName);
    if (group.length === 1 && !matchesHousehold) continue;
    if (matchesHousehold) labels.set(household.id, `${household.familyName} · Your household`);
    const details = group.map(family =>
      family.parents?.trim() || family.children?.join(", ") || family.categoryTag || "Uncategorized");
    group.forEach((family, index) => {
      const detail = details[index];
      const suffix = details.indexOf(detail) !== details.lastIndexOf(detail) ? ` · Card ${index + 1}` : "";
      labels.set(family.id, `${family.familyName} · ${detail}${suffix}`);
    });
  }
  return labels;
}

type RequestFamilyPickerProps = {
  families: Family[];
  value: string;
  onValueChange: (id: string) => void;
};

export function RequestFamilyPicker({ families, value, onValueChange }: RequestFamilyPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pickerId = useId();
  const listId = `${pickerId}-options`;
  const optionId = (id: string) => `${pickerId}-family-${id}`;

  const labels = useMemo(() => duplicateLabels(families), [families]);
  const selected = families.find((family) => family.id === value);
  const familyName = value === household.id ? household.familyName : selected?.familyName ?? "Linked family";
  const selectedLabel = selected && isFamilyArchived(selected) ? `${familyName} (archived)` : labels.get(value) ?? familyName;

  const groups = useMemo(() => {
    const categories = new Map<string, FamilyOption[]>();
    for (const family of filterFamiliesByName(families, query)) {
      const name = family.categoryTag || "Uncategorized";
      const group = categories.get(name);
      if (group) group.push(family);
      else categories.set(name, [family]);
    }
    const result = Array.from(categories.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, options]) => ({ name, options }));
    if (household.familyName.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) {
      result.unshift({ name: "Your Household", options: [household] });
    }
    return result;
  }, [families, query]);
  const options = groups.flatMap((group) => group.options);
  const activeOption = options.find((option) => option.id === activeId);

  function changeQuery(text: string) {
    setQuery(text);
    setActiveId(null);
  }

  function choose(id: string) {
    onValueChange(id);
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !options.length) return;
    if (event.key === "Enter") {
      const choice = activeOption ?? (options.length === 1 ? options[0] : undefined);
      if (choice) {
        event.preventDefault();
        choose(choice.id);
      }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

    event.preventDefault();
    const current = options.findIndex((option) => option.id === activeId);
    const next = event.key === "ArrowDown"
      ? options[current + 1] ?? options[0]
      : options[current - 1] ?? options[options.length - 1];
    setActiveId(next.id);
    document.getElementById(optionId(next.id))?.scrollIntoView({ block: "nearest" });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) changeQuery("");
        setOpen(nextOpen);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={`Link to family: ${selectedLabel}`}
          className="h-auto min-h-11 w-full justify-between whitespace-normal text-left [overflow-wrap:anywhere]"
        >
          <span className="min-w-0">{selectedLabel}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        aria-label="Link to family"
        className="@container flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-[min(20rem,calc(100vw-1rem))] flex-col gap-2 overflow-y-auto overscroll-contain p-2 [overflow-wrap:anywhere]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchRef.current?.focus();
        }}
      >
        <label htmlFor={pickerId} className="px-1 text-sm font-medium @max-[16rem]:text-xs">Search families, parents or children</label>
        <div className="flex shrink-0 items-center gap-2">
          <Input
            id={pickerId}
            ref={searchRef}
            className="min-w-0 flex-1"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={activeOption && optionId(activeOption.id)}
            autoComplete="off"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          {query && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="shrink-0 @max-[18rem]:size-[44px] @max-[18rem]:p-0"
              onClick={() => {
                changeQuery("");
                searchRef.current?.focus();
              }}
            >
              <X aria-hidden="true" className="@[18rem]:hidden" />
              <span className="@max-[18rem]:sr-only">Clear search</span>
            </Button>
          )}
        </div>
        <div id={listId} role="listbox" aria-label="Families" className="max-h-64 overflow-y-auto overscroll-contain not-empty:min-h-11">
          {groups.map(({ name, options }) => (
            <div key={options[0] === household ? "household" : `category-${name}`} role="group" aria-label={name}>
              <div aria-hidden="true" className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{name}</div>
              {options.map((option) => (
                <button
                  type="button"
                  key={option.id}
                  id={optionId(option.id)}
                  role="option"
                  aria-selected={value === option.id}
                  tabIndex={-1}
                  className={`flex min-h-11 w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted ${activeId === option.id ? "bg-muted ring-2 ring-ring ring-inset" : ""}`}
                  onClick={() => choose(option.id)}
                >
                  <Check aria-hidden="true" className={`h-4 w-4 shrink-0 ${value === option.id ? "" : "invisible"}`} />
                  {labels.get(option.id) ?? option.familyName}
                </button>
              ))}
            </div>
          ))}
        </div>
        {!options.length && <p role="status" className="px-2 text-sm text-muted-foreground">No matching families</p>}
      </PopoverContent>
    </Popover>
  );
}
