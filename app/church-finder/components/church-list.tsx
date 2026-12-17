"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { ChurchObservation } from "./church-observation";
import type { ChurchListItem, EvaluationStatus } from "@/types/church";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, ExternalLink, MapPin } from "lucide-react";
import badgesJson from "@/lib/references/badges.json";
import { secondaryDifferenceBadges } from "@/lib/church-evaluation/policy";
import { discoveryWebsite } from "@/lib/church-evaluation/website";
import { useEffect, useRef, type MouseEvent } from "react";

const STATUS: Record<EvaluationStatus, { style: string; label: string; description: string }> = {
  recommended: {
    style: "status--recommended", label: "Recommended",
    description: "We can commend this church based on essentials affirmed on its site.",
  },
  biblically_sound_with_differences: {
    style: "status--info", label: "Biblically Sound",
    description: "Affirms essentials but differs on secondary positions or Reformed identity.",
  },
  limited_information: {
    style: "status--warning", label: "Limited Information",
    description: "We found too little information to confirm the church’s beliefs. Ask the church for clarification.",
  },
  not_endorsed: {
    style: "status--danger", label: "Not Endorsed",
    description: "We cannot endorse this church based on its published beliefs.",
  },
};

const badgeDetails: Record<string, { category: string; description: string }> = badgesJson;
const categoryPriority: Record<string, number> = { red_flag: 0, theological: 1, practice: 2, structure: 3, info: 4 };
const priority = (badge: string) => categoryPriority[badgeDetails[badge]?.category] ?? 5;

type ChurchListProps = {
  items: ChurchListItem[];
  page: number;
  pageSize: number;
  total: number;
  loading?: boolean;
  onPageChange: (page: number) => void;
  onSelect: (church: ChurchListItem, trigger: HTMLAnchorElement | HTMLButtonElement) => void;
  showingResults: boolean;
};

function formatLocation(church: ChurchListItem): string {
  if (church.city && church.state) return `${church.city}, ${church.state}`;
  if (church.city) return church.city;
  if (church.state) return church.state;
  return "Location unavailable";
}

function plainClick(event: MouseEvent) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function ChurchCard({ church, onSelect }: { church: ChurchListItem; onSelect: ChurchListProps["onSelect"] }) {
  const title = useRef<HTMLAnchorElement>(null);
  const website = church.website && discoveryWebsite(church.website);
  const status = church.status && STATUS[church.status];
  const { label, confidence } = church.denomination;
  const badges = [...church.badges].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  const maxBadges = church.serviceTimes.length > 2 ? 5 : 3;
  const moreBadges = badges.length - maxBadges;

  function openCard(event: MouseEvent<HTMLDivElement>) {
    // The title is the keyboard action. Leave separate controls, tooltip
    // portals and text selections alone when extending its pointer target.
    const target = event.target;
    if (!plainClick(event) || !(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (target.closest("a, button, [data-church-badge]")) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(event.currentTarget)) return;
    if (title.current) onSelect(church, title.current);
  }

  return (
    <Card
      className="min-w-0 cursor-pointer transition hover:border-primary hover:shadow-md [overflow-wrap:anywhere]"
      onClick={openCard}
    >
      <CardHeader className="space-y-1 p-4 pb-2">
        <h3 className="card-title text-xl font-semibold">
          <a
            ref={title}
            data-church-id={church.id}
            href={`/church-finder?church=${encodeURIComponent(church.id)}`}
            aria-haspopup="dialog"
            className="flex min-h-11 items-center rounded-sm text-foreground underline underline-offset-4 hover:text-primary dark:hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={event => {
              if (!plainClick(event)) return;
              event.preventDefault();
              onSelect(church, event.currentTarget);
            }}
          >
            {church.name}
          </a>
        </h3>
        <CardDescription className="flex items-start gap-1.5 text-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {formatLocation(church)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-0 text-sm">
        <div>
          <p className="mb-1 font-medium">Service times</p>
          <div className="flex flex-wrap gap-1">
            {church.serviceTimes.slice(0, 3).map(service => (
              <span key={service.id} className="badge--neutral px-2 py-0.5">{service.label}</span>
            ))}
            {!church.serviceTimes.length && <span className="text-foreground/80">Not listed</span>}
            {church.serviceTimes.length > 3 && <span>{church.serviceTimes.length - 3} more in details</span>}
          </div>
          {website && (
            <a
              href={website.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-2 rounded-sm text-primary dark:text-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="inline-flex items-center gap-1 font-medium underline underline-offset-4">
                Visit website <ExternalLink className="size-4" aria-hidden="true" />
              </span>
              <span>{website.domain}</span>
            </a>
          )}
        </div>

        <div className="space-y-2 border-t pt-3">
          {status ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span data-church-badge className={`inline-block rounded-full px-3 py-1 font-medium ${status.style}`}>
                  {status.label}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-xs">{status.description}</TooltipContent>
            </Tooltip>
          ) : <p>Evaluation unavailable</p>}
          {status && <p className="text-foreground/80">Open details for evidence on essential beliefs.</p>}
          {badges.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {badges.slice(0, maxBadges).map(badge => {
                const info = badgeDetails[badge];
                const style = info?.category === "red_flag"
                  ? "badge--red-flag"
                  : secondaryDifferenceBadges.includes(badge) ? "badge--info" : "badge--neutral";
                return (
                  <Tooltip key={badge}>
                    <TooltipTrigger asChild>
                      <span data-church-badge className={`${style} px-2 py-0.5 text-xs`}>{badge}</span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-xs">
                      {info?.description ?? "No description available"}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
              {moreBadges > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-full px-3"
                  aria-label={`View ${moreBadges} more ${moreBadges === 1 ? "badge" : "badges"}`}
                  aria-haspopup="dialog"
                  onClick={event => onSelect(church, event.currentTarget)}
                >
                  +{moreBadges} more
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1 border-t pt-3">
          <p className="font-medium">Denomination</p>
          <p>{label?.trim() || "Unknown"}</p>
          {label?.trim() && typeof confidence === "number" && confidence >= 0 && confidence <= 1 && (
            <p className="text-foreground/80">Denomination confidence {Math.round(confidence * 100)}%</p>
          )}
          {church.confessionAdopted && (
            <span className="status--confessional inline-block rounded-full px-3 py-1">Confessional Reformed</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function ChurchList({ items, page, pageSize, total, loading, onPageChange, onSelect, showingResults }: ChurchListProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previousPage = useRef(page);

  useEffect(() => {
    if (!containerRef.current || page === previousPage.current) return;
    previousPage.current = page;

    // Calculate position accounting for contracted header
    const contractedHeaderHeight = 64;
    const breathingRoom = 24;
    const elementTop = containerRef.current.getBoundingClientRect().top + window.scrollY;
    const scrollToPosition = elementTop - contractedHeaderHeight - breathingRoom;

    window.scrollTo({
      top: scrollToPosition,
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [page]);

  const paginationControls = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground/80">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex max-w-full flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page <= 1 || loading}
          onClick={() => onPageChange(1)}
          aria-label="Go to first page"
        >
          <ChevronFirst className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page <= 1 || loading}
          onClick={() => onPageChange(page - 1)}
          aria-label="Go to previous page"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <span className="px-1">
          Page {page} / {totalPages}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page >= totalPages || loading}
          onClick={() => onPageChange(page + 1)}
          aria-label="Go to next page"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page >= totalPages || loading}
          onClick={() => onPageChange(totalPages)}
          aria-label="Go to last page"
        >
          <ChevronLast className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  return (
    <div ref={containerRef} data-church-list>
      {showingResults && items.length > 0 && <ChurchObservation step="results_viewed" />}
      <TooltipProvider delayDuration={0}>
        <div className="space-y-4">
          {paginationControls}
          <div className="grid gap-3 md:grid-cols-2">
            {items.map(church => <ChurchCard key={church.id} church={church} onSelect={onSelect} />)}
          </div>

          {paginationControls}
        </div>
      </TooltipProvider>
    </div>
  );
}
