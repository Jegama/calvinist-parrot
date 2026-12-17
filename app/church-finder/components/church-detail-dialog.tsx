"use client";

import { useRef, useState } from "react";
import { z } from "zod";
import Image from "next/image";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertCircle, AlertTriangle, ChevronDown, Clock, ExternalLink, Info, MapPin, Share, Check } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import type { ChurchDetail, ChurchNote, CoreDoctrineKey } from "@/types/church";
import coreDoctrinesJson from "@/lib/references/core_doctrines.json";
import canNotEndorseJson from "@/lib/references/can_not_endorse_churches.json";
import denominationAliasesJson from "@/lib/references/denomination_aliases.json";
import badgesJson from "@/lib/references/badges.json";
import { cn } from "@/lib/utils";
import { createChurch, deleteChurch } from "@/app/church-finder/api";
import { secondaryDifferenceBadges } from "@/lib/church-evaluation/policy";
import { discoveryWebsite } from "@/lib/church-evaluation/website";
import { isClientAdminUser } from "@/lib/admin";

function normalizeDenomination(label: string): string {
  const trimmed = label.trim();
  return trimmed in denominationAliasesJson
    ? denominationAliasesJson[trimmed as keyof typeof denominationAliasesJson]
    : trimmed;
}

const CORE_LABELS: Record<CoreDoctrineKey, string> = {
  trinity: "Trinity",
  gospel: "The Gospel",
  justification_by_faith: "Justification by Faith",
  christ_deity_humanity: "Deity & Humanity of Christ",
  scripture_authority: "Authority of Scripture",
  incarnation_virgin_birth: "Incarnation & Virgin Birth",
  atonement_necessary_sufficient: "Atonement",
  resurrection_of_jesus: "Resurrection of Jesus",
  return_and_judgment: "Return & Judgment",
  character_of_god: "Character of God",
};

const STATUS_CONFIG = {
  recommended: {
    title: "Recommended",
    className: "status--recommended",
    description: "The church affirms the required essentials and publishes strong evidence of Reformed beliefs.",
  },
  biblically_sound_with_differences: {
    title: "Biblically Sound (With Differences)",
    className: "status--info",
    description: "The church affirms the required essentials. The difference may involve secondary beliefs, the detail available or how the church identifies its tradition.",
  },
  limited_information: {
    title: "Limited Information",
    className: "status--warning",
    description: "We couldn’t confirm every required essential from the available statements. Ask the church about any gaps.",
  },
  not_endorsed: {
    title: "Not Endorsed",
    className: "status--danger",
    description: "We cannot endorse this church based on the published positions shown here.",
  },
};

const sourceUrl = z.httpUrl();
const sectionTrigger = "group flex w-full items-center justify-between rounded-lg border border-control bg-card p-4 text-left font-semibold shadow-xs hover:bg-muted/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function referencePages(church: ChurchDetail | null) {
  const pages = new Map<string, string>();
  if (!church) return pages;
  function add(label: string, url?: string | null) {
    if (url && !pages.has(url) && sourceUrl.safeParse(url).success) pages.set(url, label);
  }

  for (const [label, url] of Object.entries(church.bestPages)) add(formatDoctrineKey(label), url);
  const raw = church.evaluation?.raw;
  add("Confession", raw?.church?.confession?.source_url);
  for (const note of raw?.church?.notes ?? []) add(formatDoctrineKey(note.label), note.source_url);
  for (const page of raw?.metadata?.source_pages ?? []) add("Page reviewed", page.resolved_url ?? page.requested_url);
  return pages;
}

type ChurchDetailDialogProps = {
  church: ChurchDetail | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onChurchUpdated?: (church: ChurchDetail) => void;
  onChurchDeleted?: (churchId: string) => void;
};

export function ChurchDetailDialog({
  church,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onChurchUpdated,
  onChurchDeleted,
}: ChurchDetailDialogProps) {
  const { user } = useAuth();
  const evaluation = church?.evaluation;
  const confessionInferredCore = evaluation?.raw?.metadata?.confession_inferred_core ?? [];
  const [copied, setCopied] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const isAdmin = isClientAdminUser(user);

  const reEvaluateMutation = useMutation({
    mutationFn: async () => {
      if (!church?.website) throw new Error("No website available");
      const updatedChurch = await createChurch({
        website: church.website,
        forceReEvaluate: true,
      });
      return updatedChurch;
    },
    onSuccess: (updatedChurch) => {
      if (onChurchUpdated) {
        onChurchUpdated(updatedChurch);
      }
    },
  });

  const deleteChurchMutation = useMutation({
    mutationFn: async () => {
      if (!church?.id) throw new Error("No church selected");
      const result = await deleteChurch(church.id);
      return result.id;
    },
    onSuccess: (deletedId) => {
      onChurchDeleted?.(deletedId);
      onOpenChange(false);
    },
  });

  // Check if denomination is in the non-endorsement list
  const denominationLabel = church?.denomination?.label?.trim();
  const canonicalName = denominationLabel ? normalizeDenomination(denominationLabel) : null;
  const denominationNote =
    canonicalName && canonicalName in canNotEndorseJson
      ? canNotEndorseJson[canonicalName as keyof typeof canNotEndorseJson]
      : null;

  const site = church?.website && discoveryWebsite(church.website);
  const confidence = church?.denomination?.confidence;
  const status = evaluation && STATUS_CONFIG[evaluation.status];
  const sources = referencePages(church);
  // Coverage includes affirmations through adopted confessions. A direct
  // disagreement has a source but does not count as support for an essential.
  const doctrines = Object.entries(evaluation?.coreDoctrines ?? {});
  const affirmed = doctrines.filter(([, value]) => value === "true").length;
  const differences = doctrines.filter(([, value]) => value === "false");
  const unknown = doctrines.filter(([, value]) => value === "unknown").length;
  const redFlagBadges = evaluation?.badges.filter(badge =>
    badgesJson[badge as keyof typeof badgesJson]?.category === "red_flag"
  ) ?? [];

  // Composite doctrines can have multiple supporting excerpts from different pages.
  const notes = new Map<string, ChurchNote[]>();
  const remainingNotes = [];
  for (const note of evaluation?.raw?.church?.notes ?? []) {
    const key = note.label.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[^a-z0-9_]/g, "");
    if (Object.hasOwn(CORE_LABELS, key)) notes.set(key, [...(notes.get(key) ?? []), note]);
    else remainingNotes.push(note);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-church-detail=""
        onOpenAutoFocus={event => {
          event.preventDefault();
          titleRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        className="inset-0 m-auto flex h-fit max-h-[92dvh] max-w-[95vw] translate-none flex-col gap-0 overflow-hidden rounded-lg p-0 sm:max-w-2xl lg:max-w-4xl [&>button:last-child]:right-1 [&>button:last-child]:top-1 [&>button:last-child]:grid [&>button:last-child]:size-11 [&>button:last-child]:place-items-center"
      >
        <DialogHeader className="shrink-0 border-b py-3 pr-14 pl-4 text-left sm:pl-6">
          <DialogTitle ref={titleRef} tabIndex={-1} className="max-h-[25dvh] overflow-y-auto text-xl leading-tight font-semibold wrap-anywhere sm:text-2xl">
            {church?.name ?? "Loading…"}
          </DialogTitle>
        </DialogHeader>
        <TooltipProvider delayDuration={0}>
          {church ? (
            <div
              key={church.id}
              role="region"
              aria-label="Church details"
              tabIndex={0}
              className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 wrap-anywhere focus-visible:-outline-offset-2 sm:px-6 sm:pb-6"
            >
              <div>
                <DialogDescription className="text-foreground/80">
                  {[church.city, church.state].filter(Boolean).join(", ") || "Location unavailable"}
                  {site && <span className="block sm:ml-3 sm:inline">{site.domain}</span>}
                </DialogDescription>
                <div className="mt-2 flex flex-wrap gap-2">
                  {site && (
                    <Button asChild className="min-h-11">
                      <a href={site.url} target="_blank" rel="noopener noreferrer">
                        Visit website <ExternalLink aria-hidden="true" />
                      </a>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="min-h-11 shrink-0 focus-visible:ring-inset focus-visible:ring-2"
                    onClick={async () => {
                      if (!church) return;
                      const url = `${window.location.origin}/church-finder?church=${encodeURIComponent(church.id)}`;
                      const title = church.name ? `Church Finder – ${church.name}` : "Church Finder";
                      const text = church.website ? `Details and evaluation for ${church.name}` : `Church details`;
                      try {
                        // Attempt native share first (if supported)
                        const nav = navigator as Navigator & {
                          share?: (data: ShareData) => Promise<void>;
                        };
                        if (typeof nav.share === "function") {
                          await nav.share({ title, text, url });
                          return;
                        }
                      } catch (err: unknown) {
                        const name = (err as { name?: string }).name;
                        if (name === "AbortError" || name === "NotAllowedError") {
                          // User dismissed/denied share sheet; do nothing
                          return;
                        }
                        // Otherwise fall through to copy
                      }
                      try {
                        await navigator.clipboard.writeText(url);
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 2000);
                      } catch {
                        // Very old browsers: show prompt as last resort
                        window.prompt("Copy this link", url);
                      }
                    }}
                    aria-label="Share church link"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4" />
                        <span className="ml-2">Copied</span>
                      </>
                    ) : (
                      <>
                        <Share className="h-4 w-4" />
                        <span className="ml-1">Share</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <section className="grid gap-4 rounded-lg border border-border bg-card p-4 text-sm shadow-xs sm:grid-cols-2">
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 text-base font-semibold">
                    <Clock className="size-4 text-primary" aria-hidden="true" /> Service times
                  </h3>
                  {church.serviceTimes.length ? (
                    <ul className="space-y-1">
                      {church.serviceTimes.map(service => <li key={service.id}>{service.label}</li>)}
                    </ul>
                  ) : <p>Contact the church for service times.</p>}
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 text-base font-semibold">
                    <MapPin className="size-4 text-primary" aria-hidden="true" /> Meeting address
                  </h3>
                  {church.addresses.map(address => (
                    <div key={address.id}>
                      <p>{[address.street1, address.street2].filter(Boolean).join(", ")}</p>
                      <p>{[address.city, address.state, address.postCode].filter(Boolean).join(", ")}</p>
                      {address.isPrimary && church.addresses.length > 1 && <span className="mr-2 text-xs">Primary</span>}
                      {address.sourceUrl && sourceUrl.safeParse(address.sourceUrl).success && (
                        <a href={address.sourceUrl} target="_blank" rel="noopener noreferrer"
                          className="text-primary dark:text-sky-300 underline underline-offset-2">Address source</a>
                      )}
                    </div>
                  ))}
                  <p className="text-foreground/80">
                    {church.addresses.length
                      ? "Confirm the location before visiting. A listed address may be for mail."
                      : "Contact the church for the meeting location."}
                  </p>
                </div>
                {(church.email || church.phone) && (
                  <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-3 sm:col-span-2">
                    {church.email && <a className="text-primary dark:text-sky-300 underline underline-offset-2" href={`mailto:${church.email}`}>{church.email}</a>}
                    {church.phone && <a className="text-primary dark:text-sky-300 underline underline-offset-2" href={`tel:${church.phone}`}>{church.phone}</a>}
                  </div>
                )}
              </section>

              <section className="space-y-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="mr-auto text-lg font-semibold">Evaluation evidence</h3>
                  {status && <span className={cn("rounded-full px-3 py-1 font-medium", status.className)}>{status.title}</span>}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    {evaluation ? (
                      <>
                        <p className="font-semibold">Evidence found for {affirmed} of {evaluation.coreTotalCount} essentials</p>
                        <p className="text-foreground/80">
                          {confessionInferredCore.length
                            ? `${evaluation.coreOnSiteCount} affirmed directly and ${confessionInferredCore.length} through an adopted confession.`
                            : "Counts affirmations in church statements and adopted confessions."}
                        </p>
                        {differences.length > 0 && (
                          <p className="font-medium">
                            The church states a different belief on {differences.map(([key]) => CORE_LABELS[key as CoreDoctrineKey]).join(", ")}.
                          </p>
                        )}
                        {unknown > 0 && (
                          <p>No statement found for {unknown} {unknown === 1 ? "essential" : "essentials"}. A gap in public evidence does not mean disagreement.</p>
                        )}
                      </>
                    ) : <p>We have not evaluated this church yet.</p>}
                  </div>
                  <div className="min-w-0 space-y-1 sm:border-l sm:border-border sm:pl-4">
                    <h4 className="font-semibold">Denomination</h4>
                    <p>{denominationLabel || "Unknown"}</p>
                    {denominationLabel && typeof confidence === "number" && confidence >= 0 && confidence <= 1 && (
                      <>
                        <p>Denomination confidence <strong>{Math.round(confidence * 100)}%</strong></p>
                        <p className="text-foreground/80">How certain we are about the denomination.</p>
                      </>
                    )}
                  </div>
                </div>
                {status && <p>{status.description}</p>}
                {church.confessionAdopted && (
                  <div className="flex items-center gap-3">
                    <Image src="/confessional_seal.png" alt="" width={52} height={52} className="shrink-0" />
                    <div>
                      <p className="font-semibold">Confessional Reformed</p>
                      <p>{evaluation?.raw?.church?.confession?.name || "The church publicly adopts a historic Reformed confession."}</p>
                    </div>
                  </div>
                )}
                <Collapsible>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <CollapsibleTrigger asChild>
                      <Button variant="outline" className="group min-h-11">
                        View sources <ChevronDown className="group-data-[state=open]:rotate-180" aria-hidden="true" />
                      </Button>
                    </CollapsibleTrigger>
                    <a href="mailto:contact@calvinistparrotministries.org"
                      className="py-2 text-primary dark:text-sky-300 underline underline-offset-2">Suggest a correction</a>
                  </div>
                  <CollapsibleContent className="mt-3 space-y-2 rounded-lg border border-border bg-card p-4">
                    {sources.size ? Array.from(sources, ([url, label]) => (
                      <p key={url}>
                        <span className="mr-2 font-medium">{label}</span>
                        <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary dark:text-sky-300 underline underline-offset-2">
                          {url}
                        </a>
                      </p>
                    )) : <p>No source links were saved for this listing.</p>}
                    <p className="text-foreground/80">For corrections, please email us the page link and what needs changing.</p>
                  </CollapsibleContent>
                </Collapsible>
              </section>

              {evaluation && (
                <section className="space-y-4">
                  <Collapsible>
                    <CollapsibleTrigger className={sectionTrigger}>
                      Core doctrines
                      <ChevronDown className="size-5 group-data-[state=open]:rotate-180" aria-hidden="true" />
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-3 space-y-3">
                      {doctrines.map(([key, value]) => {
                        const doctrine = key as CoreDoctrineKey;
                        const throughConfession = value === "true" && confessionInferredCore.includes(doctrine);
                        const confession = evaluation.raw?.church?.confession;
                        const excerpts = notes.get(key) ?? [];
                        return (
                          <div key={key} className="space-y-2 rounded-md border border-border bg-card p-4 text-sm">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="font-semibold">{CORE_LABELS[doctrine]}</h4>
                              <span className={cn(
                                "rounded-lg px-2 py-1",
                                value === "true" ? "status--recommended" : value === "false" ? "status--danger" : "bg-muted"
                              )}>
                                {value === "true" ? "Affirmed" : value === "false" ? "The church states a different belief" : "No statement found"}
                              </span>
                            </div>
                            {throughConfession && (
                              <p>
                                Affirmed through {confession?.name || "the church’s adopted confession"}.{" "}
                                {confession?.source_url && sourceUrl.safeParse(confession.source_url).success && (
                                  <a href={confession.source_url} target="_blank" rel="noopener noreferrer"
                                    className="text-primary dark:text-sky-300 underline underline-offset-2">View confession adoption</a>
                                )}
                              </p>
                            )}
                            {excerpts.map((note, index) => (
                              <blockquote key={index} className="border-l-2 border-border pl-3">
                                <p>{note.text}</p>
                                {note.source_url && sourceUrl.safeParse(note.source_url).success && (
                                  <a href={note.source_url} target="_blank" rel="noopener noreferrer"
                                    className="text-primary dark:text-sky-300 underline underline-offset-2">View source</a>
                                )}
                              </blockquote>
                            ))}
                            {value !== "unknown" && !throughConfession && !excerpts.length && (
                              <p className="text-foreground/80">The saved evaluation has no direct quotation for this belief.</p>
                            )}
                            {value === "false" && (
                              <div>
                                <p className="font-medium">What we believe</p>
                                <p>{coreDoctrinesJson[doctrine]}</p>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </CollapsibleContent>
                  </Collapsible>

                  {/* Other Doctrines - Collapsible */}
                  {(Object.keys(evaluation.secondary ?? {}).length > 0 ||
                    Object.keys(evaluation.tertiary ?? {}).length > 0) && (
                      <Collapsible>
                        <CollapsibleTrigger className={sectionTrigger}>
                          Other doctrines and practices
                          <ChevronDown className="size-5 group-data-[state=open]:rotate-180" aria-hidden="true" />
                        </CollapsibleTrigger>
                        <CollapsibleContent className="mt-4">
                          <div className="grid gap-4 md:grid-cols-2">
                            {Object.keys(evaluation.secondary ?? {}).length > 0 && (
                              <div className="space-y-2 rounded-md border border-border bg-card shadow-xs p-4">
                                <h4 className="text-base font-semibold text-foreground">Doctrines</h4>
                                <ul className="space-y-2 text-sm">
                                  {Object.entries(evaluation.secondary ?? {}).map(([key, value]) => (
                                    <li key={key} className="flex flex-col">
                                      <span className="font-medium text-foreground">{formatDoctrineKey(key)}</span>
                                      <span className="text-foreground/80">{value ?? "Not specified"}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {Object.keys(evaluation.tertiary ?? {}).length > 0 && (
                              <div className="space-y-2 rounded-md border border-border bg-card shadow-xs p-4">
                                <h4 className="text-base font-semibold text-foreground">Additional Positions</h4>
                                <ul className="space-y-2 text-sm">
                                  {Object.entries(evaluation.tertiary ?? {}).map(([key, value]) => (
                                    <li key={key} className="flex flex-col">
                                      <span className="font-medium text-foreground">{formatDoctrineKey(key)}</span>
                                      <span className="text-foreground/80">{value ?? "Not specified"}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    )}

                  {/* Remaining Notes - Only show notes not already in core doctrines */}
                  {remainingNotes.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-base font-semibold text-foreground">Additional Notes & Sources</h4>
                      <ul className="space-y-2 text-sm">
                        {remainingNotes.map((note, idx) => (
                          <li
                            key={`${note.label}-${note.source_url}-${idx}`}
                            className="rounded-md border border-border bg-card shadow-xs p-3"
                          >
                            <p className="font-medium text-foreground">{note.label}</p>
                            <p className="text-foreground/80">{note.text}</p>
                            {note.source_url && sourceUrl.safeParse(note.source_url).success && (
                              <a
                                href={note.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 inline-flex items-center text-xs text-primary dark:text-sky-300 underline underline-offset-2"
                              >
                                View source →
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              {/* Red Flag Badges Warning - Positions We Can't Endorse */}
              {redFlagBadges.length > 0 && (
                <div className="space-y-4 rounded-lg p-4 shadow-md status--danger">
                  <h3 className="text-lg font-semibold flex items-center gap-2">
                    ⚠️ Serious Concerns (Positions We Cannot Endorse)
                  </h3>
                  <p className="text-sm font-medium">
                    We cannot endorse these published positions.
                  </p>
                  <div className="space-y-3">
                    {redFlagBadges.map((badge) => {
                      const badgeInfo = badgesJson[badge as keyof typeof badgesJson];
                      return (
                        <div
                          key={badge}
                          className="rounded-md border border-destructive/30 bg-background p-3 shadow-xs"
                        >
                          <p className="mb-2 font-semibold text-foreground">{badge}</p>
                          <p className="text-sm text-foreground/80">
                            {badgeInfo?.description ?? "No description available"}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Denomination-Specific Note */}
              {denominationNote && (
                <Alert className="status--warning">
                  <AlertTriangle className="h-4 w-4 status-text--warning" />
                  <AlertTitle className="status-text--warning">About {denominationLabel}</AlertTitle>
                  <AlertDescription className="status-text--warning">
                    <p className="mb-2">{denominationNote.note}</p>
                    {denominationNote.denies && denominationNote.denies.length > 0 && (
                      <div className="mt-3 space-y-1">
                        <p className="font-medium">This denomination typically denies:</p>
                        <ul className="ml-4 list-disc space-y-1">
                          {denominationNote.denies.map((item, idx) => (
                            <li key={idx}>{item.doctrine}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {/* At a Glance - Badges */}
              {evaluation && evaluation.badges.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-lg font-semibold text-foreground">At a Glance</h3>
                  <div className="flex flex-wrap gap-2">
                    {evaluation.badges.map((badge) => {
                      const badgeInfo = badgesJson[badge as keyof typeof badgesJson];
                      const isRedFlag = badgeInfo?.category === "red_flag";
                      const isSecondaryDifference = secondaryDifferenceBadges.includes(badge);
                      const badgeClasses = isRedFlag
                        ? "badge--red-flag px-3 py-1.5 text-sm font-medium"
                        : isSecondaryDifference
                          ? "badge--info px-3 py-1.5 text-sm font-medium"
                          : "badge--neutral px-3 py-1.5 text-sm font-medium";

                      return (
                        <Tooltip key={badge}>
                          <TooltipTrigger asChild>
                            <span className={badgeClasses}>{badge}</span>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" className="max-w-sm">
                            <p>{badgeInfo?.description ?? "No description available"}</p>
                          </TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Admin Re-evaluation Section */}
              {isAdmin && church.website && (
                <>
                  <Separator />
                  <section className="space-y-3">
                    <h3 className="text-base font-semibold text-foreground">Admin Actions</h3>
                    <Alert className="bg-primary/5 border-primary/20 dark:bg-primary/10 dark:border-primary/30">
                      <Info className="h-4 w-4 text-primary!" />
                      <AlertTitle className="text-primary font-semibold">Re-evaluate Church</AlertTitle>
                      <AlertDescription className="space-y-3">
                        <p className="text-foreground/80">
                          This will re-run the evaluation pipeline for this church using the current website content.
                          The existing evaluation will be replaced.
                        </p>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                          <code className="min-w-0 flex-1 overflow-x-auto rounded bg-muted px-2 py-1 text-xs text-foreground">
                            {church.website}
                          </code>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => reEvaluateMutation.mutate()}
                            disabled={reEvaluateMutation.status === "pending"}
                            className="shrink-0"
                          >
                            {reEvaluateMutation.status === "pending" ? <Spinner /> : "Re-evaluate"}
                          </Button>
                        </div>
                        {reEvaluateMutation.isError && (
                          <p className="text-sm text-destructive">
                            {reEvaluateMutation.error instanceof Error
                              ? reEvaluateMutation.error.message
                              : "Re-evaluation failed"}
                          </p>
                        )}
                        {reEvaluateMutation.isSuccess && (
                          <p className="text-sm text-success">
                            ✓ Re-evaluation complete! The page will refresh with updated data.
                          </p>
                        )}
                      </AlertDescription>
                    </Alert>

                    <Alert className="bg-destructive/5 border-destructive/20 dark:bg-destructive/10 dark:border-destructive/30">
                      <AlertCircle className="h-4 w-4 text-destructive!" />
                      <AlertTitle className="text-destructive font-semibold">Delete Church</AlertTitle>
                      <AlertDescription className="space-y-3">
                        <p className="text-foreground/80">
                          This permanently deletes the church and all related addresses, service times, and evaluations.
                          This cannot be undone.
                        </p>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                          <code className="min-w-0 flex-1 overflow-x-auto rounded bg-muted px-2 py-1 text-xs text-foreground">
                            {church.name}
                          </code>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => {
                              if (!church) return;
                              const ok = window.confirm(
                                `Delete “${church.name}”? This cannot be undone.`
                              );
                              if (!ok) return;
                              deleteChurchMutation.mutate();
                            }}
                            disabled={deleteChurchMutation.status === "pending"}
                            className="shrink-0"
                          >
                            {deleteChurchMutation.status === "pending" ? <Spinner /> : "Delete"}
                          </Button>
                        </div>
                        {deleteChurchMutation.isError && (
                          <p className="text-sm text-destructive">
                            {deleteChurchMutation.error instanceof Error
                              ? deleteChurchMutation.error.message
                              : "Delete failed"}
                          </p>
                        )}
                      </AlertDescription>
                    </Alert>
                  </section>
                </>
              )}
            </div>
          ) : (
            <DialogDescription className="flex h-48 items-center justify-center text-foreground/80">
              Loading church details…
            </DialogDescription>
          )}
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  );
}

function formatDoctrineKey(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}
