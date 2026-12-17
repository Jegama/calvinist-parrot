"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChurchFilters } from "../api";
import { DEFAULT_STATUS, statusLabels, type DirectoryFilterControls } from "./directory-summary";

type ViewMode = "list" | "map";

type ChurchFiltersProps = DirectoryFilterControls & {
  availableStates: string[];
  denominations: string[];
  viewMode: ViewMode;
  onViewModeChange: (view: ViewMode) => void;
};

const triggerClass = "h-auto min-h-11 gap-2 text-left whitespace-normal [&>span]:line-clamp-none [&>span]:[overflow-wrap:anywhere] [&>svg]:shrink-0";
const menuClass = "w-(--radix-select-trigger-width)";
const optionClass = "min-h-11 [overflow-wrap:anywhere]";

export function ChurchFiltersBar({
  availableStates,
  denominations,
  filters,
  onFiltersChange,
  onReset,
  viewMode,
  onViewModeChange,
}: ChurchFiltersProps) {
  const prefix = useId();

  return (
    <Card className="border-border bg-card shadow-xs">
      <CardHeader className="p-5 pb-0">
        <CardTitle>Filter churches</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-5">
        <div role="group" aria-label="Directory view" className="flex w-full flex-wrap gap-1 rounded-md border border-control bg-muted/30 p-1">
          {(["list", "map"] as const).map(mode => (
            <Button
              key={mode}
              type="button"
              variant={viewMode === mode ? "default" : "ghost"}
              aria-pressed={viewMode === mode}
              className="min-h-11 flex-1 px-2 aria-pressed:underline decoration-2 underline-offset-4"
              onClick={() => onViewModeChange(mode)}
            >
              {mode === "list" ? "List View" : "Map View"}
            </Button>
          ))}
        </div>

        {(["state", "denomination"] as const).map(key => {
          const choices = key === "state" ? availableStates : denominations;
          const inputId = `${prefix}-${key}`;
          return (
            <div key={key} className="space-y-2">
              <Label htmlFor={inputId}>{key === "state" ? "State" : "Denomination"}</Label>
              <Select
                value={filters[key] ?? "all"}
                onValueChange={value => onFiltersChange(prev => ({ ...prev, page: 1, [key]: value === "all" ? null : value }))}
              >
                <SelectTrigger id={inputId} className={triggerClass}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={menuClass}>
                  <SelectItem value="all" className={optionClass}>{key === "state" ? "All states" : "All denominations"}</SelectItem>
                  {choices.map(choice => (
                    <SelectItem key={choice} value={choice} className={optionClass}>{choice}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        })}

        <div className="space-y-2">
          <Label htmlFor={`${prefix}-status`}>Church Status</Label>
          <Select
            value={filters.status ?? DEFAULT_STATUS}
            onValueChange={value => onFiltersChange(prev => ({ ...prev, page: 1, status: value as ChurchFilters["status"] }))}
          >
            <SelectTrigger id={`${prefix}-status`} className={triggerClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className={menuClass}>
              {Object.entries(statusLabels).map(([value, label]) => (
                <SelectItem key={value} value={value} className={optionClass}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" variant="outline" className="min-h-11 w-full" onClick={onReset}>
          Reset filters
        </Button>
      </CardContent>
    </Card>
  );
}
