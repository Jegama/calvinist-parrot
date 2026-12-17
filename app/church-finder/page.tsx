"use client";

import Link from "next/link";
import { useChurchNavigation } from "./use-church-navigation";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChurchDetail, ChurchListItem } from "@/types/church";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { DEFAULT_STATUS, DirectorySummary } from "./components/directory-summary";
import { ChurchDetailDialog } from "./components/church-detail-dialog";
import { ChurchDiscoveryPanel } from "./components/church-discovery-panel";
import { ChurchFiltersBar } from "./components/church-filters";
import { ChurchObservation, ChurchView } from "./components/church-observation";
import { ChurchList } from "./components/church-list";
import { ChurchMap } from "./components/church-map";
import type { ChurchFilters } from "./api";
import { ChurchNotFound, fetchChurchDetail, fetchChurches, fetchChurchMeta } from "./api";

type ViewMode = "list" | "map";

const CLIENT_PAGE_SIZE = 10;
const SERVER_PAGE_SIZE = 50;
const EMPTY_CHURCHES: ChurchListItem[] = [];

const DEFAULT_FILTERS: ChurchFilters = {
  state: null,
  city: null,
  denomination: null,
  confessional: null,
  status: DEFAULT_STATUS,
};

function ChurchFinderClient() {
  const [filters, setFilters] = useState<ChurchFilters>(DEFAULT_FILTERS);
  const [requestedPage, setListPage] = useState(1);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [deletedChurch, setDeletedChurch] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const filtersContainerRef = useRef<HTMLDivElement | null>(null);
  const directoryRef = useRef<HTMLElement | null>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const addHeading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  const [mapHeight, setMapHeight] = useState<number | null>(null);
  const { selectedChurchId, explicitSelection, openListing, openDiscoveredChurch, closeDetail, restoreFocus } =
    useChurchNavigation(directoryRef, addTrigger);
  const detailOpen = !!selectedChurchId;

  // Ref cleanup runs before React removes Retry or Reset filters and focus is lost.
  const keepDirectoryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) directoryRef.current?.focus({ preventScroll: true });
    };
  }, []);

  const toggleDiscovery = (open: boolean) => {
    focusHeading.current = open;
    setDiscoveryOpen(open);
    if (!open) addTrigger.current?.focus();
  };

  useLayoutEffect(() => {
    if (!discoveryOpen || !focusHeading.current) return;
    focusHeading.current = false;
    const heading = addHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "nearest",
    });
  }, [discoveryOpen]);

  const updateMapHeight = useCallback((next: number) => {
    if (!Number.isFinite(next) || next <= 0) {
      return;
    }
    setMapHeight((prev) => {
      if (prev === null) {
        return next;
      }
      if (Math.abs(prev - next) < 1) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const element = filtersContainerRef.current;
    if (!element) {
      return;
    }

    const target = (element.firstElementChild ?? element) as HTMLElement;

    const measure = () => {
      updateMapHeight(target.getBoundingClientRect().height);
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      updateMapHeight(entry.contentRect.height);
    });

    observer.observe(target);

    return () => observer.disconnect();
  }, [updateMapHeight]);

  const queryClient = useQueryClient();

  const churchQueryKey = useMemo(
    () => [
      "churches",
      filters.state ?? "",
      filters.city ?? "",
      filters.denomination ?? "",
      filters.confessional ?? "all",
      filters.status ?? DEFAULT_STATUS,
    ],
    [filters.state, filters.city, filters.denomination, filters.confessional, filters.status]
  );

  const churchQuery = useQuery({
    queryKey: churchQueryKey,
    queryFn: () => fetchChurches({ ...filters, pageSize: SERVER_PAGE_SIZE }, { fetchAll: true }),
    // Surface offline reads instead of leaving the directory paused on loading.
    networkMode: "always",
    refetchOnReconnect: true,
    retry: false,
  });

  const metaQuery = useQuery({
    queryKey: ["churches", "meta"],
    queryFn: fetchChurchMeta,
    staleTime: 1000 * 60 * 10,
  });

  // Phase 2: Use useQuery for church details with caching
  const detailQuery = useQuery({
    queryKey: ["church-detail", selectedChurchId],
    queryFn: () => fetchChurchDetail(selectedChurchId!),
    retry: (attempt, error) => !(error instanceof ChurchNotFound) && attempt < 3,
    enabled: !!selectedChurchId && detailOpen,
    staleTime: 1000 * 60 * 60, // 1 hour - evaluations don't change often
    gcTime: 1000 * 60 * 60 * 24, // Keep in cache for 24 hours
  });

  const handleFiltersChange = useCallback(
    (next: ChurchFilters | ((prev: ChurchFilters) => ChurchFilters)) => {
      setFilters((prev) => {
        const nextFilters = typeof next === "function" ? next(prev) : next;

        if (
          prev.state === nextFilters.state &&
          prev.city === nextFilters.city &&
          prev.denomination === nextFilters.denomination &&
          prev.confessional === nextFilters.confessional &&
          prev.status === nextFilters.status
        ) {
          return prev;
        }
        return nextFilters;
      });
      setListPage(1);
    },
    [setListPage]
  );

  const handleResetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setListPage(1);
  }, []);

  const handlePageChange = useCallback(
    (page: number) => {
      setListPage(page);
    },
    [setListPage]
  );

  // An evaluation can finish while someone is typing the next website.
  // Refresh the directory without changing the filters, page or open detail.
  const handleChurchCreated = async (church?: ChurchDetail) => {
    if (church) queryClient.setQueryData(["church-detail", church.id], church);
    // Supersede reads started before the save, including earlier filters.
    // Otherwise a late response can mark an outdated list fresh on Reset.
    await queryClient.cancelQueries({ queryKey: ["churches"], fetchStatus: "fetching" });
    void queryClient.invalidateQueries({ queryKey: ["churches"], refetchType: "active" });
  };

  const handleChurchUpdated = useCallback(
    (church: ChurchDetail) => {
      // Update the cache with the re-evaluated church
      queryClient.setQueryData(["church-detail", church.id], church);

      // Invalidate list queries to show updated data
      void queryClient.invalidateQueries({ queryKey: ["churches"], refetchType: "active" });
    },
    [queryClient]
  );

  const handleChurchDeleted = useCallback(
    (churchId: string) => {
      setDeletedChurch(churchId);
      queryClient.removeQueries({ queryKey: ["church-detail", churchId], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["churches"], refetchType: "active" });
      void queryClient.invalidateQueries({ queryKey: ["churches", "meta"], refetchType: "active" });
    },
    [queryClient]
  );

  // Shared links to missing churches return to the directory.
  useEffect(() => {
    if (selectedChurchId && detailQuery.isError) closeDetail();
  }, [selectedChurchId, detailQuery.isError, closeDetail]);

  const churches = churchQuery.data?.items ?? EMPTY_CHURCHES;
  const hasResults = churches.length > 0;
  const hasFilters = Boolean(filters.city || filters.state || filters.denomination || filters.confessional ||
    filters.status !== DEFAULT_FILTERS.status);
  const empty = churchQuery.isSuccess && !churchQuery.isFetching && !hasResults;
  // Retrying without cached data returns this query to pending until it settles.
  const showRetry = churchQuery.isError || (churchQuery.isPending && churchQuery.errorUpdateCount > 0);
  let notice = "";
  if (churchQuery.isFetching) {
    notice = hasResults ? "Refreshing churches…" : viewMode === "map" ? "Loading map data…" : "Loading churches…";
  } else if (churchQuery.isLoadingError) {
    notice = "We couldn’t load churches.";
  } else if (churchQuery.isRefetchError) {
    notice = "We couldn’t refresh these results.";
    if (hasResults) notice += viewMode === "map" ? " Showing the previous map." : " Showing the previous list.";
  } else if (empty) {
    // Even the default status excludes some listings. A filtered zero alone
    // cannot tell us that the entire directory is empty.
    if (!hasFilters && metaQuery.isSuccess && metaQuery.data.totals?.overall === 0) {
      notice = "There are no churches in the directory yet.";
    } else {
      notice = "No churches match your filters.";
      if (!hasFilters) notice += " Try a different church status.";
    }
  }

  const totalPages = Math.max(1, Math.ceil(churches.length / CLIENT_PAGE_SIZE));
  const listPage = Math.min(requestedPage, totalPages);
  const paginatedChurches = useMemo(() => {
    if (!churches.length) return [];
    const start = (listPage - 1) * CLIENT_PAGE_SIZE;
    return churches.slice(start, start + CLIENT_PAGE_SIZE);
  }, [churches, listPage]);

  return (
    <div className="container mx-auto px-4 py-8 max-w-7xl">
      <header className="mb-6 space-y-2">
        <h1 className="text-3xl font-serif font-bold text-foreground">Church Finder</h1>
        <p className="max-w-prose text-foreground/80">
          Find a church by city, state or denomination. We evaluate what churches publish about their beliefs.
          {" "}If you spot a mistake,{" "}
          <a className="underline underline-offset-4" href="mailto:contact@calvinistparrotministries.org">let us know</a>.
        </p>
        <div className="flex flex-wrap gap-x-5 text-sm font-medium">
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/church-finder/guide">How evaluations work</Link>
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/doctrinal-statement">View our doctrinal statement</Link>
        </div>
      </header>

      <Collapsible open={discoveryOpen} onOpenChange={toggleDiscovery} className="mb-5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-36 flex-1 text-sm font-medium" htmlFor="city-filter">
            Search by city
            <span className="relative mt-1.5 block">
              <Search aria-hidden="true" className="pointer-events-none absolute top-3.5 left-3 size-4 text-foreground/80" />
              <Input
                id="city-filter"
                type="search"
                className="h-11 pl-9 pointer-coarse:text-base"
                placeholder="e.g., Houston"
                value={filters.city ?? ""}
                onChange={event => {
                  const city = event.target.value || null;
                  handleFiltersChange(prev => ({ ...prev, city }));
                }}
              />
            </span>
          </label>
          <CollapsibleTrigger asChild>
            <Button ref={addTrigger} type="button" className="min-h-11 scroll-mt-24">
              <Plus aria-hidden="true" /> Add a church
            </Button>
          </CollapsibleTrigger>
        </div>
        <div
          className="mt-3"
          onKeyDown={event => {
            if (discoveryOpen && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
              event.preventDefault();
              toggleDiscovery(false);
            }
          }}
        >
          {discoveryOpen && (
            <div className="mb-3 flex items-center justify-between gap-2">
              <Button type="button" variant="outline" className="order-last min-h-11" onClick={() => toggleDiscovery(false)}>
                <X aria-hidden="true" /> Close
              </Button>
              <h2 ref={addHeading} tabIndex={-1} className="scroll-mt-24 scroll-mb-36 text-2xl font-serif font-semibold">Add a church</h2>
            </div>
          )}
          <ChurchDiscoveryPanel
            expanded={discoveryOpen}
            missingId={detailQuery.error instanceof ChurchNotFound ? selectedChurchId : deletedChurch}
            onChurchCreated={handleChurchCreated}
            onChurchView={openDiscoveredChurch}
            onExpand={() => setDiscoveryOpen(true)}
          />
        </div>
      </Collapsible>

      {/* Main content grid: List on left, Filters on right (desktop) */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="space-y-4">
          {/* Filters shown between discovery and list on mobile */}
          <div className="lg:hidden">
            <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="flex min-h-11 w-full items-center justify-between">
                  <span className="font-semibold">Filter churches</span>
                  <ChevronDown className={`h-4 w-4 transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-4">
                <ChurchFiltersBar
                  availableStates={metaQuery.data?.states ?? []}
                  denominations={metaQuery.data?.denominations ?? []}
                  filters={filters}
                  onFiltersChange={handleFiltersChange}
                  onReset={handleResetFilters}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                />
              </CollapsibleContent>
            </Collapsible>
          </div>

          <DirectorySummary
            count={empty || hasResults ? churches.length : undefined}
            filters={filters}
            onFiltersChange={handleFiltersChange}
            onReset={handleResetFilters}
          />
          <section ref={directoryRef} aria-label="Church directory results" tabIndex={-1} className="space-y-4 rounded-lg">
            <div className={notice ? "flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm text-card-foreground" : "sr-only"}>
              <p id="church-directory-notice" aria-live="polite" aria-atomic="true">{notice}</p>
              {showRetry && (
                <Button
                  ref={keepDirectoryFocus}
                  type="button"
                  className="min-h-11 aria-disabled:cursor-wait"
                  aria-describedby="church-directory-notice"
                  aria-disabled={churchQuery.isFetching}
                  aria-busy={churchQuery.isFetching}
                  onClick={() => {
                    if (!churchQuery.isFetching) void churchQuery.refetch({ cancelRefetch: false });
                  }}
                >
                  Retry
                </Button>
              )}
              {empty && hasFilters && (
                <Button ref={keepDirectoryFocus} type="button" className="min-h-11" variant="outline" onClick={handleResetFilters}>
                  Reset filters
                </Button>
              )}
            </div>
            {hasResults && (
              viewMode === "list" ? (
                <ChurchList
                  showingResults={!detailOpen}
                  items={paginatedChurches}
                  page={listPage}
                  pageSize={CLIENT_PAGE_SIZE}
                  total={churches.length}
                  loading={churchQuery.isFetching}
                  onPageChange={handlePageChange}
                  onSelect={openListing}
                />
              ) : (
                <ChurchMap showingResults={!detailOpen} churches={churches} onSelect={openListing} height={mapHeight} />
              )
            )}
          </section>
        </div>

        {/* Filters sidebar - Desktop only */}
        <div className="hidden lg:block lg:self-start" ref={filtersContainerRef}>
          <ChurchFiltersBar
            availableStates={metaQuery.data?.states ?? []}
            denominations={metaQuery.data?.denominations ?? []}
            filters={filters}
            onFiltersChange={handleFiltersChange}
            onReset={handleResetFilters}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
          />
        </div>
      </div>

      {detailOpen && explicitSelection && detailQuery.data?.id === explicitSelection && (
        <ChurchObservation step="detail_opened" />
      )}
      <ChurchDetailDialog
        open={detailOpen}
        onOpenChange={open => { if (!open) closeDetail(); }}
        church={detailQuery.data ?? null}
        onCloseAutoFocus={restoreFocus}
        onChurchUpdated={handleChurchUpdated}
        onChurchDeleted={handleChurchDeleted}
      />
    </div>
  );
}

export default function ChurchFinderPage() {
  return (
    <Suspense
      fallback={
        <div className="container mx-auto px-4 py-8 max-w-7xl">
          <header className="mb-8">
            <h1 className="text-3xl font-bold text-foreground mb-2">Church Finder</h1>
            <p className="text-foreground/80">Loading…</p>
          </header>
          <div className="rounded-lg border border-border bg-card shadow-xs p-6 text-center text-sm text-foreground/80">
            Preparing church data…
          </div>
        </div>
      }
    >
      <ChurchView><ChurchFinderClient /></ChurchView>
    </Suspense>
  );
}
