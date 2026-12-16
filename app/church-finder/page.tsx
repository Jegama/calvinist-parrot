"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChurchDetail, ChurchListItem } from "@/types/church";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Info } from "lucide-react";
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
  status: "exclude_red_flag_and_limited", // Exclude non-endorsed and limited info churches by default
};

// Dialog navigation stays in this history entry, including its anonymous view ID.
function setChurchInUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("church", id);
  else url.searchParams.delete("church");
  // Next restores its router metadata for native history changes. Passing its
  // private marker here would label this as an internal update and skip useSearchParams.
  const state = { ...window.history.state };
  delete state.__NA;
  window.history.replaceState(state, "", url);
}

function ChurchFinderClient() {
  const [filters, setFilters] = useState<ChurchFilters>(DEFAULT_FILTERS);
  const [requestedPage, setListPage] = useState(1);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [explicitSelection, setExplicitSelection] = useState<string | null>(null);
  const [deletedChurch, setDeletedChurch] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const filtersContainerRef = useRef<HTMLDivElement | null>(null);
  const directoryRef = useRef<HTMLElement | null>(null);
  const discoveryRef = useRef<HTMLDivElement | null>(null);
  const discoveryTrigger = useRef<HTMLButtonElement | null>(null);
  const [mapHeight, setMapHeight] = useState<number | null>(null);
  const selectedChurchId = useSearchParams().get("church");
  const detailOpen = !!selectedChurchId;

  // Ref cleanup runs before React removes Retry or Reset filters and focus is lost.
  const keepDirectoryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) directoryRef.current?.focus({ preventScroll: true });
    };
  }, []);

  const handleScrollToDiscovery = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setDiscoveryOpen(true);
    // Slight delay to ensure the collapsible has started opening before scrolling
    setTimeout(() => {
      discoveryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
  }, []);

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
      filters.status ?? "exclude_red_flag_and_limited",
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

  const handleSelect = (church: ChurchListItem) => {
    setExplicitSelection(church.id);
    setChurchInUrl(church.id);
  };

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

  const handleChurchView = (id: string, trigger: HTMLButtonElement) => {
    discoveryTrigger.current = trigger;
    setExplicitSelection(id);
    setChurchInUrl(id);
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
    if (selectedChurchId && detailQuery.isError) setChurchInUrl(null);
  }, [selectedChurchId, detailQuery.isError]);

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
      <header className="mb-8">
        <h1 className="text-3xl font-serif font-bold text-foreground mb-2">Church Finder</h1>
        <p className="text-muted-foreground mb-4">
          We&apos;re building a community-maintained directory to help believers find churches anchored in the Gospel
          and the essentials of the faith. Filter by location and denominational distinctives, and contribute by{" "}
          <button
            onClick={handleScrollToDiscovery}
            className="text-primary font-medium underline underline-offset-4 hover:text-primary/80 focus:outline-hidden focus:ring-2 focus:ring-primary focus:ring-offset-2 rounded-sm"
          >
            adding churches
          </button>{" "}
          so others can benefit.
        </p>
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 mb-4">
          <Button variant="outline" asChild className="w-full sm:w-auto">
            <Link href="/doctrinal-statement">View Our Doctrinal Statement</Link>
          </Button>
          <Button variant="outline" asChild className="w-full sm:w-auto">
            <Link href="/church-finder/guide">How evaluations work</Link>
          </Button>
        </div>
        <Alert className="bg-card border-border shadow-xs">
          <Info className="h-4 w-4 text-primary" />
          <AlertTitle className="text-foreground font-semibold">How these evaluations work</AlertTitle>
          <AlertDescription className="text-foreground/80">
            We summarize what a church states on its website—nothing more. If something isn&apos;t clearly written
            online, we can&apos;t infer their position. If you see an error,{" "}
            <a
              href="mailto:contact@calvinistparrotministries.org"
              className="text-primary underline underline-offset-2 hover:no-underline"
            >
              email us
            </a>{" "}
            with the page link and what needs correction.
          </AlertDescription>
        </Alert>
      </header>

      {/* Main content grid: List on left, Filters on right (desktop) */}
      <div className="grid gap-6 lg:grid-cols-[1fr_320px] lg:items-start">
        <div className="space-y-4">
          {/* Filters shown between discovery and list on mobile */}
          <div className="lg:hidden">
            <Collapsible open={filtersOpen} onOpenChange={setFiltersOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full flex items-center justify-between">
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
                  onSelect={handleSelect}
                />
              ) : (
                <ChurchMap showingResults={!detailOpen} churches={churches} onSelect={handleSelect} height={mapHeight} />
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

      {/* Discovery Panel - moved to bottom for crowd-sourced contribution */}
      <div className="mt-8" ref={discoveryRef}>
        <Collapsible open={discoveryOpen} onOpenChange={setDiscoveryOpen} className="lg:open">
          <CollapsibleTrigger asChild className="lg:hidden">
            <Button variant="outline" className="w-full flex items-center justify-between mb-4">
              <span className="font-semibold">Add a church to our directory</span>
              <ChevronDown className={`h-4 w-4 transition-transform ${discoveryOpen ? "rotate-180" : ""}`} />
            </Button>
          </CollapsibleTrigger>
          <ChurchDiscoveryPanel
            missingId={detailQuery.error instanceof ChurchNotFound ? selectedChurchId : deletedChurch}
            onChurchCreated={handleChurchCreated}
            onChurchView={handleChurchView}
            onExpand={() => setDiscoveryOpen(true)}
          />
        </Collapsible>
      </div>

      {detailOpen && explicitSelection && detailQuery.data?.id === explicitSelection && (
        <ChurchObservation step="detail_opened" />
      )}
      <ChurchDetailDialog
        open={detailOpen}
        onOpenChange={(open) => {
          if (!open) {
            setExplicitSelection(null);
            setChurchInUrl(null);
          }
        }}
        church={detailQuery.data ?? null}
        onCloseAutoFocus={event => {
          const trigger = discoveryTrigger.current;
          discoveryTrigger.current = null;
          if (!trigger) return;
          event.preventDefault();
          trigger.focus();
          // A deletion or a narrower layout can remove or hide the trigger.
          if (document.activeElement !== trigger) {
            const fallback = discoveryRef.current?.querySelectorAll<HTMLElement>("button, input");
            Array.from(fallback ?? []).find(el => el.getClientRects().length && !el.matches(":disabled"))?.focus();
          }
        }}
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
            <p className="text-muted-foreground">Loading…</p>
          </header>
          <div className="rounded-lg border border-border bg-card shadow-xs p-6 text-center text-sm text-muted-foreground">
            Preparing church data…
          </div>
        </div>
      }
    >
      <ChurchView><ChurchFinderClient /></ChurchView>
    </Suspense>
  );
}
