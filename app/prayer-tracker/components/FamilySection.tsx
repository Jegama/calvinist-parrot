"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardTitleButton } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Family, NewFamilyFormState } from "../types";
import { useCallback, useMemo, useRef, useState } from "react";
import { categoryOption, formatRelative, isFamilyArchived, resolveCategoryTag, withSelectedCategory } from "../utils";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { ARCHIVED_CATEGORY } from "../constants";

const joinClassNames = (base: string, extra?: string) => {
  if (!extra) return base;
  return [base, extra].filter(Boolean).join(" ");
};

// A two-column grid can shrink enough to clamp scrollY on rotation. Keep
// the same card and offset, including the second column of an open detail.
function keepFamilyInView(grid: HTMLDivElement | null) {
  if (!grid) return;
  let width = window.innerWidth;
  let adjustedScroll = -1;
  let anchor: { card: Element; top: number } | undefined;
  const remember = (event?: Event) => {
    if (width !== window.innerWidth || (event?.type === "scroll" && adjustedScroll === window.scrollY)) return;
    // The header can keep shrinking after focus moves into the dialog.
    // Background scrolling must not replace the family that opened it.
    if (anchor?.card.isConnected && document.activeElement?.closest('[role="dialog"]')) return;
    adjustedScroll = -1;
    const cards = Array.from(grid.children);
    const header = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
    const selected = cards.find(card => card.contains(event?.target instanceof Element ? event.target : document.activeElement));
    const bounds = selected?.getBoundingClientRect();
    const card = bounds && bounds.top < window.innerHeight && bounds.bottom > header ? selected
      : grid.getBoundingClientRect().top < header && cards.find(card => card.getBoundingClientRect().bottom > header);
    anchor = card ? { card, top: card.getBoundingClientRect().top } : undefined;
  };
  const reflow = () => {
    if (width === window.innerWidth) return;
    width = window.innerWidth;
    if (!anchor?.card.isConnected) return;
    const top = Math.min(anchor.top, window.innerHeight - 80);
    window.scrollBy({ top: anchor.card.getBoundingClientRect().top - top, behavior: "instant" });
    adjustedScroll = window.scrollY;
  };
  remember();
  // Paging and filtering can replace cards without scrolling. Watch only
  // direct children so opening details keeps the selected card as the anchor.
  const observer = new MutationObserver(() => remember());
  observer.observe(grid, { childList: true });
  grid.addEventListener("focusin", remember);
  grid.addEventListener("click", remember);
  window.addEventListener("scroll", remember);
  window.addEventListener("resize", reflow);
  return () => {
    observer.disconnect();
    grid.removeEventListener("focusin", remember);
    grid.removeEventListener("click", remember);
    window.removeEventListener("scroll", remember);
    window.removeEventListener("resize", reflow);
  };
}

type FamilySectionProps = {
  className?: string;
  newFamily: NewFamilyFormState;
  familyFormError: string | null;
  categories: string[];
  categoryFilter: string;
  familySearch: string;
  filteredFamilies: Family[];
  onNewFamilyChange: (changes: Partial<NewFamilyFormState>) => void;
  onCreateFamily: () => void;
  onCategoryFilterChange: (value: string) => void;
  onFamilySearchChange: (value: string) => void;
  onEditFamily: (family: Family) => void;
  onViewFamilyDetail: (family: Family) => void;
  onAddRequest: (familyId: string, trigger: HTMLButtonElement) => void;
};

export function FamilySection({
  className,
  newFamily,
  familyFormError,
  categories,
  categoryFilter,
  familySearch,
  filteredFamilies,
  onNewFamilyChange,
  onCreateFamily,
  onCategoryFilterChange,
  onFamilySearchChange,
  onEditFamily,
  onViewFamilyDetail,
  onAddRequest,
}: FamilySectionProps) {
  const search = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);

  // Pagination state
  const PAGE_SIZE = 10;
  const [pagesByCategory, setPagesByCategory] = useState<Record<string, number>>({});
  const total = filteredFamilies.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activePage = Object.hasOwn(pagesByCategory, categoryFilter) ? pagesByCategory[categoryFilter] : 1;
  const currentPage = Math.min(activePage, totalPages);

  const setPageForFilter = useCallback(
    (nextPage: number) => {
      setPagesByCategory((prev) => {
        const clamped = Math.max(1, Math.min(nextPage, totalPages));
        if (prev[categoryFilter] === clamped) {
          return prev;
        }
        return { ...prev, [categoryFilter]: clamped };
      });
    },
    [categoryFilter, totalPages]
  );

  const handleCategoryFilterChange = useCallback(
    (value: string) => {
      if (value !== categoryFilter) {
        setPagesByCategory((prev) => (prev[value] === 1 ? prev : { ...prev, [value]: 1 }));
      }
      onCategoryFilterChange(value);
    },
    [categoryFilter, onCategoryFilterChange]
  );

  const pagedFamilies = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredFamilies.slice(start, start + PAGE_SIZE);
  }, [filteredFamilies, currentPage]);

  const canPrev = currentPage > 1;
  const canNext = currentPage < totalPages;
  const filterCategories = withSelectedCategory([...categories, ARCHIVED_CATEGORY], categoryFilter);
  const newFamilyCategories = withSelectedCategory(categories, resolveCategoryTag(newFamily.categorySelect, ""));
  const emptyCategory = !familySearch && categoryFilter && total === 0;
  const showArchiveMetadata = categoryFilter === ARCHIVED_CATEGORY;

  const paginationControls = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <span>
        {Math.min((currentPage - 1) * PAGE_SIZE + 1, total)}-{Math.min(currentPage * PAGE_SIZE, total)} of {total}
        {categoryFilter ? ` in ${categoryFilter}` : ""} · Page {currentPage} / {totalPages}
      </span>
      <div className="flex max-w-full items-center gap-1 [&>button]:size-11 [&>button]:px-0">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(1)}
          disabled={!canPrev}
          aria-label="Go to first page"
        >
          <ChevronFirst className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(currentPage - 1)}
          disabled={!canPrev}
          aria-label="Go to previous page"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(currentPage + 1)}
          disabled={!canNext}
          aria-label="Go to next page"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(totalPages)}
          disabled={!canNext}
          aria-label="Go to last page"
        >
          <ChevronLast className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  return (
    <Card className={joinClassNames("", className)}>
      <CardHeader className="space-y-2">
        <CardTitle className="text-2xl font-serif">Family Cards</CardTitle>
        <CardDescription>
          Choose a family name to view details and prayer requests.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
          <label className="following-child:mt-1 text-sm font-medium">
            <span>Search families, parents or children</span>
            <span className="relative block">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={search}
                id="family-directory-search"
                type="search"
                className="h-11 pl-10"
                placeholder="Search by name"
                value={familySearch}
                onChange={(event) => {
                  onFamilySearchChange(event.target.value);
                  setPageForFilter(1);
                }}
              />
            </span>
          </label>
          <Select
            value={categoryFilter ? categoryOption(categoryFilter) : "all"}
            onValueChange={value => handleCategoryFilterChange(resolveCategoryTag(value, ""))}
          >
            <SelectTrigger aria-label="Filter by category" className="h-11">
              <SelectValue placeholder="Filter by category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {filterCategories.map(category => (
                <SelectItem key={category} value={categoryOption(category)}>{category}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" className="min-h-11" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? "Hide form" : "Add a family"}
          </Button>
          {(familySearch || emptyCategory) && (
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => {
              if (emptyCategory) handleCategoryFilterChange("");
              else {
                onFamilySearchChange("");
                setPageForFilter(1);
              }
              search.current?.focus();
            }}>
              {emptyCategory ? "Clear filter" : "Clear search"}
            </Button>
          )}
        </div>
        {adding && (
          <div className="space-y-4 rounded-2xl border border-primary/10 bg-muted/30 p-4">
            <h3 className="text-base font-serif text-foreground">Add a new family</h3>
            <div className="grid gap-3 md:grid-cols-2">
              <Input
                aria-label="Family name" placeholder="Family name"
                value={newFamily.familyName}
                onChange={(event) => onNewFamilyChange({ familyName: event.target.value })}
              />
              <Input
                aria-label="Parents" placeholder="Parents"
                value={newFamily.parents}
                onChange={(event) => onNewFamilyChange({ parents: event.target.value })}
              />
              <Input
                aria-label="Children (comma-separated)" placeholder="Children (comma-separated)"
                value={newFamily.children}
                onChange={(event) => onNewFamilyChange({ children: event.target.value })}
              />
              <div className="space-y-2">
                <Select
                  value={newFamily.categorySelect}
                  onValueChange={(value) =>
                    onNewFamilyChange({
                      categorySelect: value,
                      customCategory: value === "__custom" ? newFamily.customCategory : "",
                    })
                  }
                >
                  <SelectTrigger aria-label="New family category">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No category</SelectItem>
                    {newFamilyCategories.map((category) => (
                      <SelectItem key={category} value={categoryOption(category)}>
                        {category}
                      </SelectItem>
                    ))}
                    <SelectItem value="__custom">Add new category...</SelectItem>
                  </SelectContent>
                </Select>
                {newFamily.categorySelect === "__custom" && (
                  <Input
                    aria-label="New category name" placeholder="New category name"
                    value={newFamily.customCategory}
                    onChange={(event) => onNewFamilyChange({ customCategory: event.target.value })}
                  />
                )}
              </div>
            </div>
            {familyFormError && <p role="alert" className="text-xs text-destructive">{familyFormError}</p>}
            <Button onClick={onCreateFamily} className="w-full md:w-auto">
              Add Family
            </Button>
          </div>
        )}

        {filteredFamilies.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {familySearch.trim() || categoryFilter ? "No matching families" : "Add a family card to get started."}
          </p>
        ) : (
          <div className="space-y-4">
            {paginationControls}

            <div ref={keepFamilyInView} className="grid gap-4 md:grid-cols-2">
              {pagedFamilies.map((family) => {
                const isArchived = isFamilyArchived(family);
                return (
                  <div
                    key={family.id}
                    className={joinClassNames(
                      "relative rounded-xl border border-border/60 bg-card p-4 shadow-xs transition-colors [overflow-wrap:anywhere] hover:border-primary/40",
                      isArchived ? "opacity-75" : ""
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-primary/70" aria-hidden="true" />
                          <h4 className="min-w-0 flex-1 text-base font-serif font-semibold">
                            <CardTitleButton
                              id={`family-title-${family.id}`}
                              aria-label={`View details for ${family.familyName}`}
                              aria-haspopup="dialog"
                              onClick={() => onViewFamilyDetail(family)}
                            >
                              {family.familyName}
                            </CardTitleButton>
                          </h4>
                        </div>
                        <div className="flex flex-wrap gap-2 text-[11px] font-medium">
                          {family.categoryTag && family.categoryTag !== ARCHIVED_CATEGORY && (
                            <span className="inline-flex items-center rounded-full border border-border/70 bg-background/80 px-2 py-0.5">
                              {family.categoryTag}
                            </span>
                          )}
                          {isArchived && (
                            <span className="inline-flex items-center rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-destructive">
                              Archived
                            </span>
                          )}
                        </div>
                      </div>
                      <Button size="sm" variant="outline" className="relative z-10 min-h-11"
                        aria-label={`Edit family ${family.familyName}`} onClick={() => onEditFamily(family)}>
                        Edit
                      </Button>
                    </div>
                    <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                      {family.parents && <p>Parents: {family.parents}</p>}
                      {Array.isArray(family.children) && family.children.length > 0 && (
                        <p>Children: {family.children.join(", ")}</p>
                      )}
                      {showArchiveMetadata && family.archivedAt ? (
                        <p>Archived: {formatRelative(family.archivedAt)}</p>
                      ) : (
                        <p>
                          Last prayed: {formatRelative(family.lastPrayedAt)}
                          {family.lastPrayedBy?.displayName ? ` - by ${family.lastPrayedBy.displayName}` : ""}
                        </p>
                      )}
                    </div>
                    {!isArchived && (
                      <Button type="button" variant="outline" className="relative z-10 mt-3 h-auto min-h-11 whitespace-normal"
                        aria-label={`Add a request for ${family.familyName}`} aria-haspopup="dialog"
                        onClick={event => onAddRequest(family.id, event.currentTarget)}>
                        Add a request
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>

            {paginationControls}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
