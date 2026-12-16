"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { CollapsibleContent } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import type { ChurchDetail } from "@/types/church";
import { discoveryWebsite } from "@/lib/church-evaluation/website";
import { createChurch } from "../api";
import { useChurchDiscovery, type Submission } from "../use-church-discovery";
import { ChurchObservation } from "./church-observation";
import { isClientAdminUser } from "@/lib/admin";

type BulkReEvaluationProgress = {
  total: number;
  current: number;
  currentChurchName: string;
  completed: string[];
  failed: Array<{ name: string; error: string }>;
};

type ChurchDiscoveryPanelProps = {
  missingId: string | null;
  onChurchCreated: (church?: ChurchDetail) => void;
  onChurchView: (id: string, trigger: HTMLButtonElement) => void;
  onExpand: () => void;
};

function statusMessage(item: Submission) {
  switch (item.status) {
    case "sending": return "Checking this website…";
    case "checking": return "Checking for an update…";
    case "pending":
      switch (item.stage) {
        case "reading": return "Reading the church website";
        case "reviewing": return "Reviewing beliefs";
        case "saving": return "Saving the listing";
        default: return "Checking this website…";
      }
    case "offline": return "We lost the connection. We couldn’t confirm whether this church was saved.";
    case "failed": return "We couldn’t complete the evaluation.";
    case "retry": return "We couldn’t find a saved church or a check in progress.";
    case "existing": return "This church is already in the directory.";
    case "saved": return `${item.domain} is ready.`;
  }
}

function ElapsedTime({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  return (
    <span role="timer" aria-live="off" className="tabular-nums">
      {seconds} {seconds === 1 ? "second" : "seconds"} elapsed
    </span>
  );
}

function actionLabel(item?: Submission) {
  if (!item || item.status === "retry" || item.status === "failed") return null;
  if (item.churchId) return "Show result";
  return item.status === "offline" ? "View status" : "View progress";
}

// A city refresh or reconnect can remove a link or recovery button while
// someone is still on it. Keep focus local to the surviving row or card.
function keepActionFocus(control: HTMLElement | null) {
  if (!control) return;
  return () => {
    if (document.activeElement !== control) return;
    const target = control.closest("li")?.querySelector("button") ?? control.closest<HTMLElement>('[role="group"]');
    target?.focus({ preventScroll: true });
  };
}

function rowInView(row: HTMLLIElement) {
  const bounds = row.getBoundingClientRect();
  return bounds.bottom > 0 && bounds.top < window.innerHeight;
}

function CandidateError({ item }: { item: Submission }) {
  useLayoutEffect(() => {
    const action = document.getElementById("church-retry-" + item.domain);
    if (!action || document.activeElement !== action) return;
    const row = action.closest("li");
    if (!row) return;
    // Inserting the message can push Retry past the edge. Leave the reader
    // alone if they already scrolled away while the check was running.
    if (rowInView(row)) {
      row.scrollIntoView({ block: "nearest" });
    }
  }, [item.domain]);

  return (
    <p id={"church-error-" + item.domain} className="mt-2 font-medium">
      {item.status === "offline" ? statusMessage(item) : `We couldn’t check ${item.domain}.`}
    </p>
  );
}

export function ChurchDiscoveryPanel(props: ChurchDiscoveryPanelProps) {
  const { user, initializing, loading, draftGeneration, identityUnavailable, refresh } = useAuth();
  const [confirmation, setConfirmation] = useState<"checking" | "ready" | "failed">("checking");
  const [owner, setOwner] = useState<string | null>(null);
  const revision = useRef(0);
  const editor = useRef<HTMLDivElement>(null);
  const previousField = useRef<HTMLInputElement>(null);
  const confirm = useCallback(async () => {
    const current = ++revision.current;
    setConfirmation("checking");
    const confirmed = await refresh();
    if (revision.current === current) setConfirmation(confirmed ? "ready" : "failed");
  }, [refresh]);
  const enter = useEffectEvent(() => {
    // The provider owns the cold lookup, including interrupted sign-out.
    if (initializing) setConfirmation("ready");
    else void confirm();
  });
  const mask = useEffectEvent(() => {
    revision.current++;
    setConfirmation("checking");
  });

  // Login in another tab changes the session without changing the logout
  // generation. Check on every visit, including a guest's return from the guide.
  useLayoutEffect(() => {
    let away = document.hidden;
    const visit = revision.current;
    const hide = () => {
      if (away) return;
      away = true;
      const active = document.activeElement;
      previousField.current = active instanceof HTMLInputElement && editor.current?.contains(active) ? active : null;
      flushSync(() => mask());
    };
    const resume = () => {
      if (!away || document.hidden) return;
      away = false;
      void confirm();
    };
    const visibility = () => document.hidden ? hide() : resume();
    const show = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    window.addEventListener("blur", hide);
    window.addEventListener("focus", resume);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", visibility);
    queueMicrotask(() => { if (!away && revision.current === visit) enter(); });
    return () => {
      mask();
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [confirm]);

  // Keep the confirmed owner's editor mounted but hidden during the check.
  // In-memory edits and pending work can be the only copy if storage is blocked.
  const ready = confirmation === "ready" && !loading && !identityUnavailable;
  const storageKey = ready ? "parrot:church-finder:" + JSON.stringify([draftGeneration, user?.$id ?? null]) : owner;
  if (storageKey !== owner) setOwner(storageKey);
  useLayoutEffect(() => {
    if (!ready) return;
    const field = previousField.current;
    previousField.current = null;
    // A different owner mounts a new form. Never transfer focus to its fields.
    if (field?.isConnected && document.activeElement === document.body) field.focus();
  }, [ready]);
  return (
    <>
      {((confirmation === "ready" && !loading && identityUnavailable) || confirmation === "failed") && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4 text-sm">
          <p role="alert">We couldn’t check who is using this tab. Try again to open church submissions.</p>
          <Button type="button" className="min-h-11" onClick={() => void confirm()}>Try again</Button>
        </div>
      )}
      {storageKey && (
        <div ref={editor} hidden={!ready}>
          <DiscoveryForm key={storageKey} storageKey={storageKey} {...props} />
        </div>
      )}
    </>
  );
}

function DiscoveryForm({
  storageKey, missingId, onChurchCreated, onChurchView, onExpand,
}: ChurchDiscoveryPanelProps & { storageKey: string }) {
  const { user } = useAuth();
  const discovery = useChurchDiscovery(storageKey, missingId, onChurchCreated);
  const { data, resume, storageError } = discovery;
  const [invalidWebsite, setInvalidWebsite] = useState(false);
  const [viewedChecks, setViewedChecks] = useState<string[]>([]);
  const websiteInput = useRef<HTMLInputElement>(null);
  const cityInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const keepSearchFocus = useCallback((row: HTMLLIElement | null) => {
    if (!row) return;
    return () => {
      if (!row.contains(document.activeElement)) return;
      // Search may be several screens above a removed result. Reveal it
      // unless the reader has already scrolled away from that result.
      searchButton.current?.focus({ preventScroll: !rowInView(row) });
    };
  }, []);
  const resumeButton = useRef<HTMLButtonElement>(null);
  const focusForm = useRef(false);
  const focusDomain = useRef<string | null>(null);
  const direct = submissionFor(data.website);
  const searchFailed = data.searchOutcome === "failed";
  const emptyMessage = data.searchOutcome === "empty" && !discovery.searching
    ? `No churches found in ${data.city.trim()}.` : null;
  // Keep every visited progress card in place until resolved or dismissed.
  // Hiding on blur can move the next control between pointer down and click.
  const retained = viewedChecks.filter(domain =>
    data.submissions.some(item => item.domain === domain && item.candidateId && !item.churchId)
  );
  if (retained.length !== viewedChecks.length) setViewedChecks(retained);
  const inlineErrors = new Map<string, Submission>();
  for (const item of data.submissions) {
    if (resume || !item.candidateId || !["retry", "failed", "offline"].includes(item.status)) continue;
    if (data.results.some(result => result.id === item.candidateId && result.website === item.website && !result.churchId)) {
      inlineErrors.set(item.candidateId, item);
    }
  }

  function submissionFor(website: string, knownId?: string) {
    if (knownId) return data.submissions.find(item => item.churchId === knownId);
    const site = discoveryWebsite(website);
    // Legacy listings can share a host. Only in-flight work is shared by
    // domain. A different URL needs its own exact listing lookup.
    if (!site) return;
    return data.submissions.find(item => item.domain === site.domain && (!item.churchId || item.website === site.url));
  }

  function evaluate(website: string, selectedId?: string, knownId?: string) {
    const site = discoveryWebsite(website);
    if (!site) {
      setInvalidWebsite(true);
      websiteInput.current?.focus();
      return;
    }
    const previous = submissionFor(website, knownId);
    if (previous && actionLabel(previous)) {
      if (selectedId) discovery.select(selectedId);
      const inline = document.getElementById("church-retry-" + previous.domain);
      (inline ?? document.getElementById("church-check-" + previous.domain))?.focus();
      return;
    }
    // A candidate can be many screens below the shared progress card.
    if (!selectedId) focusDomain.current = site.domain;
    if (viewedChecks.includes(site.domain)) setViewedChecks(viewedChecks.filter(domain => domain !== site.domain));
    discovery.evaluate(website, selectedId);
  }

  function finishResume(discard: boolean) {
    if (discard) discovery.discard();
    else discovery.accept();
    focusForm.current = true;
    onExpand();
  }

  useLayoutEffect(() => {
    if (focusForm.current) {
      focusForm.current = false;
      (websiteInput.current ?? resumeButton.current)?.focus();
    } else if (focusDomain.current) {
      document.getElementById("church-check-" + focusDomain.current)?.focus();
      focusDomain.current = null;
    }
  }, [resume, data.submissions]);

  // Bulk re-evaluation state
  const [isBulkReEvaluating, setIsBulkReEvaluating] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkReEvaluationProgress | null>(null);

  const isAdmin = isClientAdminUser(user);

  const handleBulkReEvaluate = async () => {
    if (!isAdmin || !user?.$id) return;

    setIsBulkReEvaluating(true);
    setBulkProgress({
      total: 0,
      current: 0,
      currentChurchName: "Fetching churches...",
      completed: [],
      failed: [],
    });

    try {
      // Fetch all churches in one request with a very high page size
      const response = await fetch(`/api/churches?page=1&pageSize=10000`);
      if (!response.ok) {
        throw new Error("Failed to fetch churches");
      }
      const data = await response.json();
      const churches = data.items.map((item: ChurchDetail) => ({
        id: item.id,
        name: item.name,
        website: item.website,
      }));

      setBulkProgress((prev) => ({
        ...prev!,
        total: churches.length,
        currentChurchName: "Starting evaluations...",
      }));

      // Re-evaluate each church sequentially (to avoid rate limits)
      for (let i = 0; i < churches.length; i++) {
        const church = churches[i];

        setBulkProgress((prev) => ({
          ...prev!,
          current: i + 1,
          currentChurchName: church.name,
        }));

        try {
          await createChurch({
            website: church.website,
            forceReEvaluate: true,
          });

          setBulkProgress((prev) => ({
            ...prev!,
            completed: [...prev!.completed, church.name],
          }));

          // Small delay to avoid overwhelming the API
          await new Promise((resolve) => setTimeout(resolve, 1000));
        } catch (error) {
          console.error(`Failed to re-evaluate ${church.name}:`, error);
          setBulkProgress((prev) => ({
            ...prev!,
            failed: [
              ...prev!.failed,
              {
                name: church.name,
                error: error instanceof Error ? error.message : "Unknown error",
              },
            ],
          }));
        }
      }

      // Final update
      setBulkProgress((prev) => ({
        ...prev!,
        currentChurchName: "Complete!",
      }));
    } catch (error) {
      console.error("Bulk re-evaluation error:", error);
      setBulkProgress((prev) => ({
        ...prev!,
        currentChurchName: `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      }));
    } finally {
      setIsBulkReEvaluating(false);
    }
  };

  const form = (
    <Card className="border border-border bg-card shadow-xs">
      <CardHeader>
        <CardTitle className="text-xl font-semibold text-foreground">Discover and add churches</CardTitle>
        <CardDescription>
          Help grow the directory. Search by city, then evaluate a church by entering its website so others can benefit.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <section className="space-y-3">
          <h3 className="text-lg font-semibold text-foreground">Evaluate a church by website</h3>
          <div className="flex flex-col gap-3 md:flex-row">
            <Input
              ref={websiteInput}
              value={data.website}
              inputMode="url"
              autoCapitalize="none"
              aria-invalid={invalidWebsite}
              aria-describedby={invalidWebsite ? "church-website-error" : undefined}
              onChange={(event) => {
                setInvalidWebsite(false);
                discovery.editWebsite(event.target.value);
              }}
              placeholder="https://examplechurch.org"
              aria-label="Church website"
            />
            <Button
              type="button"
              onClick={() => evaluate(data.website)}
              disabled={!data.website.trim()}
              className="min-h-11 md:w-48 min-w-[160px]"
            >
              {actionLabel(direct) ?? "Evaluate & add"}
            </Button>
          </div>
          {invalidWebsite && (
            <p id="church-website-error" role="alert" className="text-sm font-medium">
              Enter a valid website, such as grace.example.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            We read what the church publishes on its website and summarize it with our evaluation pipeline. If a belief
            is not stated online, we cannot infer it.
          </p>
        </section>

        <Separator />

        <section className="space-y-3">
          <h3 className="text-lg font-semibold text-foreground">Search by city</h3>
          <p className="text-xs text-muted-foreground">
            Very basic search to find churches in a city. If you want to contribute with a better search system,
            consider{" "}
            <a
              href="https://github.com/Jegama/calvinist-parrot"
              className="underline underline-offset-2 hover:no-underline"
            >
              taking a look at our GitHub repo
            </a>
            .
          </p>
          <div className="grid gap-3 md:grid-cols-[2fr_1fr_auto]">
            <Input
              ref={cityInput}
              value={data.city}
              onChange={(event) => discovery.editLocation({ city: event.target.value })}
              placeholder="City (e.g., Houston)"
              aria-label="City name"
            />
            <Input
              value={data.state}
              onChange={(event) => discovery.editLocation({ state: event.target.value })}
              placeholder="State (optional)"
              aria-label="State name"
            />
            <Button
              ref={searchButton}
              type="button"
              onClick={() => { if (!discovery.searching) discovery.search(); }}
              className="min-h-11"
              disabled={!data.city.trim()}
              aria-disabled={discovery.searching}
              aria-describedby={searchFailed ? "church-city-error" : emptyMessage ? "church-city-empty" : undefined}
            >
              {discovery.searching ? "Searching…" : searchFailed ? "Retry" : "Search"}
            </Button>
          </div>
          {searchFailed && (
            <p id="church-city-error" role="alert" className="text-sm font-medium [overflow-wrap:anywhere]">
              {data.results.length
                ? "We couldn’t refresh these results. Showing the previous list."
                : `We couldn’t search for churches in ${data.city.trim()}.`}
            </p>
          )}
          {emptyMessage && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <p id="church-city-empty" className="min-w-0 [overflow-wrap:anywhere]">{emptyMessage}</p>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => {
                cityInput.current?.focus();
                cityInput.current?.select();
              }}>
                Try another city
              </Button>
            </div>
          )}
          {data.results.length > 0 ? (
            <div className="rounded-md border border-border bg-muted/30 p-3 text-sm shadow-xs">
              <p className="mb-3 font-semibold text-foreground">
                Found {data.results.length} {data.results.length === 1 ? "result" : "results"}
              </p>
              <ul className="space-y-3">
                {data.results.some(item => item.churchId) && <ChurchObservation step="results_viewed" />}
                {data.results.map((result) => {
                  const error = inlineErrors.get(result.id);
                  const shared = error && viewedChecks.includes(error.domain);
                  const previous = result.website ? submissionFor(result.website, result.churchId) : undefined;
                  let label = actionLabel(previous) ?? (result.churchId ? "View" : "Evaluate");
                  if (!result.website) label = "Add website";
                  if (error) label = shared ? "View status" : error.status === "offline" ? "Check again" : "Try again";

                  function activate(trigger: HTMLButtonElement) {
                    // Safari can leave a tapped button unfocused. Claim focus at
                    // the user action, never when a delayed reply arrives.
                    if (result.website && !result.churchId && (error || !actionLabel(previous))) {
                      trigger.focus({ preventScroll: true });
                    }
                    if (!result.website) {
                      discovery.select(result.id);
                      websiteInput.current?.focus();
                    } else if (error) {
                      discovery.select(result.id);
                      if (shared) document.getElementById("church-check-" + error.domain)?.focus();
                      else discovery.retry(error);
                    } else if (result.churchId && !previous) {
                      discovery.select(result.id);
                      onChurchView(result.churchId, trigger);
                    } else {
                      evaluate(result.website, result.id, result.churchId);
                    }
                  }

                  return (
                    <li
                      key={result.id}
                      ref={keepSearchFocus}
                      className="flex scroll-mt-[calc(var(--app-header-height)+0.5rem)] scroll-mb-2 flex-col items-start justify-between gap-3 rounded-md border border-border bg-card p-3 shadow-xs sm:flex-row"
                    >
                      <div className="w-full min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <p className="font-medium text-foreground">{result.name}</p>
                        {data.selectedId === result.id && <p className="text-xs font-medium">Selected church</p>}
                        <p className="text-sm text-muted-foreground">
                          {result.city || "Unknown city"}, {result.state || "Unknown state"}
                        </p>
                        {result.displayName && (
                          <p className="text-xs text-muted-foreground mt-1 truncate">{result.displayName}</p>
                        )}
                        {result.website ? (
                          <a
                            ref={keepActionFocus}
                            href={result.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs underline underline-offset-2 mt-1 inline-block"
                          >
                            {result.website}
                          </a>
                        ) : (
                          <p className="mt-1">No website listed. Add the website if you know it.</p>
                        )}
                        {error && <CandidateError item={error} />}
                      </div>
                      <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto">
                        <Button
                          type="button"
                          variant="outline"
                          id={error && !shared ? "church-retry-" + error.domain : undefined}
                          aria-describedby={error ? "church-error-" + error.domain : undefined}
                          className="min-h-11 flex-1"
                          onClick={event => activate(event.currentTarget)}
                        >
                          {label}
                        </Button>
                        {error && !shared && error.status !== "offline" && (
                          <Button ref={keepActionFocus} type="button" className="min-h-11" variant="ghost" onClick={() => {
                            document.getElementById("church-retry-" + error.domain)?.focus();
                            discovery.dismiss(error);
                          }}>
                            Dismiss
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Admin Bulk Re-evaluation Section */}
        {isAdmin && (
          <>
            <Separator />
            <section className="space-y-3">
              <h3 className="text-base font-semibold text-foreground">Admin Actions</h3>
              <Alert className="bg-primary/5 border-primary/20 dark:bg-primary/10 dark:border-primary/30">
                <Info className="h-4 w-4 text-primary!" />
                <AlertTitle className="text-primary font-semibold">Bulk Re-evaluate All Churches</AlertTitle>
                <AlertDescription className="space-y-3">
                  <p className="text-foreground/80">
                    This will re-run the evaluation pipeline for ALL churches in the database using their current
                    website content. This process may take a long time depending on the number of churches.
                  </p>

                  {bulkProgress && (
                    <div className="rounded-md border border-primary/30 bg-card p-4 space-y-3 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-foreground">
                          Progress: {bulkProgress.current} / {bulkProgress.total}
                        </span>
                        <span className="text-sm text-primary font-semibold">
                          {bulkProgress.total > 0
                            ? `${Math.round((bulkProgress.current / bulkProgress.total) * 100)}%`
                            : "0%"}
                        </span>
                      </div>

                      <div className="w-full bg-primary/10 rounded-full h-2.5">
                        <div
                          className="bg-primary h-2.5 rounded-full transition-all duration-300"
                          style={{
                            width: `${bulkProgress.total > 0 ? (bulkProgress.current / bulkProgress.total) * 100 : 0}%`,
                          }}
                        />
                      </div>

                      <p className="text-sm text-foreground">
                        <span className="font-medium">Current:</span> {bulkProgress.currentChurchName}
                      </p>

                      {bulkProgress.completed.length > 0 && (
                        <div className="text-sm">
                          <p className="font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4" />
                            Completed: {bulkProgress.completed.length}
                          </p>
                        </div>
                      )}

                      {bulkProgress.failed.length > 0 && (
                        <div className="text-sm">
                          <p className="font-medium text-destructive flex items-center gap-2">
                            <AlertTriangle className="h-4 w-4" />
                            Failed: {bulkProgress.failed.length}
                          </p>
                          <div className="mt-2 max-h-32 overflow-y-auto space-y-1">
                            {bulkProgress.failed.map((failure, idx) => (
                              <p key={idx} className="text-xs text-destructive/80">
                                • {failure.name}: {failure.error}
                              </p>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <Button
                      type="button"
                      onClick={handleBulkReEvaluate}
                      disabled={isBulkReEvaluating}
                      className="w-full sm:w-auto"
                    >
                      {isBulkReEvaluating ? (
                        <span className="flex items-center gap-2">
                          <Spinner />
                          Re-evaluating...
                        </span>
                      ) : (
                        "Start Bulk Re-evaluation"
                      )}
                    </Button>
                    {isBulkReEvaluating && (
                      <p className="text-xs text-muted-foreground">
                        Please keep this page open. This may take several minutes.
                      </p>
                    )}
                  </div>
                </AlertDescription>
              </Alert>
            </section>
          </>
        )}

        <Separator />
        <p className="text-xs text-muted-foreground">
          Notice an error?{" "}
          <a
            href="mailto:contact@calvinistparrotministries.org"
            className="underline underline-offset-2 hover:no-underline"
          >
            Email us
          </a>{" "}
          with the page link and what needs correction.
        </p>
      </CardContent>
    </Card>
  );

  return (
    <>
      {storageError && (
        <p role="alert" className="mb-4 text-sm font-medium">
          We couldn’t save your work in this tab. Keep this page open.
        </p>
      )}
      <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
        {!resume && emptyMessage && <p>{emptyMessage}</p>}
        {data.submissions.map(item => (
          <p key={item.domain} id={"church-status-" + item.domain} aria-atomic="true">
            {item.status !== "saved" && item.domain + ". "}{statusMessage(item)}
          </p>
        ))}
      </div>
      <div className="space-y-3">
        {data.submissions.map(item => (
          <div
            key={item.domain}
            id={"church-check-" + item.domain}
            role="group"
            aria-labelledby={"church-status-" + item.domain}
            tabIndex={-1}
            onFocus={() => {
              if (item.candidateId && !item.churchId && !viewedChecks.includes(item.domain)) {
                setViewedChecks([...viewedChecks, item.domain]);
              }
            }}
            className={`flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4 text-sm text-foreground scroll-mt-24 ${
              item.candidateId && inlineErrors.get(item.candidateId) === item && !viewedChecks.includes(item.domain)
                ? "lg:hidden [[data-state=open]_&]:hidden"
                : ""
            }`}
          >
            <div className="min-w-0 grow [overflow-wrap:anywhere]">
              {item.status !== "saved" && (
                <div className="flex flex-wrap items-center gap-x-3">
                  <p aria-hidden="true" className="font-semibold">{item.domain}</p>
                  {item.status === "pending" && item.startedAt && (
                    <ElapsedTime key={item.startedAt} startedAt={item.startedAt} />
                  )}
                </div>
              )}
              <p aria-hidden="true" className={item.status === "saved" ? "font-semibold" : undefined}>{statusMessage(item)}</p>
              {(item.status === "sending" || item.status === "checking" || item.status === "pending") && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {item.receipt && item.startedAt && !storageError
                    ? "You can return to Church Finder in this tab to check the result."
                    : "We’re still waiting for a result. Keep this page open."}
                </p>
              )}
            </div>
            {item.churchId && (
              <Button type="button" className="min-h-11" onClick={event => onChurchView(item.churchId!, event.currentTarget)}>
                {item.status === "existing" ? "View existing church" : "View church"}
              </Button>
            )}
            {(item.status === "offline" || item.status === "retry" || item.status === "failed") && (
              <Button ref={keepActionFocus} type="button" className="min-h-11" aria-describedby={"church-status-" + item.domain} onClick={() => {
                focusDomain.current = item.domain;
                discovery.retry(item);
              }}>
                {item.status === "offline" ? "Check again" : "Try again"}
              </Button>
            )}
            {(item.churchId || item.status === "retry" || item.status === "failed") && (
              <Button type="button" className="min-h-11" variant="outline" onClick={() => {
                discovery.dismiss(item);
                focusForm.current = true;
                onExpand();
              }}>
                Dismiss
              </Button>
            )}
          </div>
        ))}
      </div>
      {resume ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4 text-sm">
          <p className="grow font-semibold">Resume your church submission?</p>
          <Button ref={resumeButton} type="button" className="min-h-11" onClick={() => finishResume(false)}>Resume draft</Button>
          <Button type="button" className="min-h-11" variant="outline" onClick={() => finishResume(true)}>Discard draft</Button>
        </div>
      ) : (
        <CollapsibleContent forceMount className="mt-4 max-lg:data-[state=closed]:hidden">
          {form}
        </CollapsibleContent>
      )}
    </>
  );
}
