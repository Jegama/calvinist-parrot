import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { discoveryWebsite, type ChurchCheck } from "@/lib/church-evaluation/website";
import type { ChurchDetail } from "@/types/church";
import { checkChurchExists, ChurchConflict, createChurch, fetchChurchProgress, pendingProgress, searchChurches } from "./api";

// Store only the fields displayed in the city results.
const candidate = z.object({
  id: z.string(), name: z.string(), displayName: z.string().nullish(),
  city: z.string().optional(), state: z.string().optional(),
  website: z.string().nullish().transform(value => value ? discoveryWebsite(value)?.url ?? null : null),
  churchId: z.string().optional(),
});

const submission = z.object({
  website: z.string(),
  domain: z.string(),
  websiteVersion: z.number().optional(),
  candidateId: z.string().optional(),
  operationId: z.string().optional(),
  receipt: z.uuidv4().optional(),
  stage: pendingProgress.shape.stage.optional(),
  startedAt: pendingProgress.shape.startedAt.optional(),
  status: z.enum(["sending", "checking", "pending", "offline", "retry", "failed", "existing", "saved"]),
  churchId: z.string().optional(),
});

const snapshot = z.object({
  website: z.string(), websiteVersion: z.number(), city: z.string(), state: z.string(),
  results: z.array(candidate), selectedId: z.string().optional(),
  searchOutcome: z.enum(["empty", "failed"]).optional(),
  submissions: z.array(submission),
});

export type Submission = z.infer<typeof submission>;

export function statusMessage(item: Submission) {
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

type Snapshot = z.infer<typeof snapshot>;
const empty: Snapshot = {
  website: "", websiteVersion: 0, city: "", state: "", results: [], submissions: [],
  selectedId: undefined, searchOutcome: undefined,
};

function hasDraft(data: Snapshot) {
  return Boolean(data.website || data.city || data.state || data.results.length);
}

function restore(key: string) {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw) {
      const saved = snapshot.parse(JSON.parse(raw));
      for (const entry of saved.submissions) {
        if (!entry.churchId && entry.status !== "failed") entry.status = "checking";
      }
      return saved;
    }
  } catch { /* A blocked store or obsolete draft must not prevent a new submission. */ }
  return empty;
}

export function useChurchDiscovery(storageKey: string | null, missingId: string | null, onCreated: (church?: ChurchDetail) => void) {
  const [data, setData] = useState(() => storageKey ? restore(storageKey) : empty);
  const [resume, setResume] = useState(() => hasDraft(data));
  const [storageError, setStorageError] = useState(false);
  // Reserve a domain synchronously before any network call, including rapid taps.
  const latest = useRef(data);
  const lifetime = useRef<AbortController | null>(null);

  function save(changes: Partial<Snapshot>) {
    const next = { ...latest.current, ...changes };
    latest.current = next;
    setData(next);
    if (!hasDraft(next)) setResume(false);
    // Profile keeps website suggestions in memory only.
    if (!storageKey) return;
    try {
      if (hasDraft(next) || next.submissions.length) window.sessionStorage.setItem(storageKey, JSON.stringify(next));
      else window.sessionStorage.removeItem(storageKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  // Only a confirmed deletion or 404 retires a remembered link. A transient
  // failure loading the details must leave the link usable.
  const forgetListing = useEffectEvent((id: string) => {
    const { submissions, results } = latest.current;
    if (![...submissions, ...results].some(item => item.churchId === id)) return;
    save({
      submissions: submissions.map(item => item.churchId === id
        ? { ...item, status: "retry", churchId: undefined } : item),
      results: results.map(result => result.churchId === id ? { ...result, churchId: undefined } : result),
    });
  });
  useLayoutEffect(() => {
    if (missingId) forgetListing(missingId);
  }, [missingId]);

  function discard() {
    save({ ...empty, websiteVersion: latest.current.websiteVersion + 1, submissions: latest.current.submissions });
    setResume(false);
  }

  const search = useMutation({
    networkMode: "always",
    mutationFn: async ({ city, state }: { city: string; state: string }) => {
      if (!city.trim()) throw new Error("City is required for search");
      const matches = await searchChurches({ city: city.trim(), state: state.trim() || undefined });
      return Promise.all(matches.map(async item => {
        const result = candidate.parse({
          id: item.id, name: item.name, displayName: item.displayName,
          website: typeof item.website === "string" ? item.website : null,
          city: item.address?.city, state: item.address?.state,
        });
        if (!result.website) return result;
        const check = await checkChurchExists(result.website).catch(() => null);
        return { ...result, churchId: check?.exists ? check.churchId : undefined };
      }));
    },
  });

  function editLocation(changes: { city: string } | { state: string }) {
    // Detach the earlier search's completion callback as soon as its input changes.
    search.reset();
    save({ ...changes, results: [], selectedId: undefined, searchOutcome: undefined });
  }

  function showResults(matches: Snapshot["results"]) {
    const current = latest.current;
    const submissions = [...current.submissions];
    const recovered: Submission[] = [];
    const results = matches.map(result => {
      if (!result.churchId) return result;
      const index = submissions.findIndex(item => item.website === result.website);
      if (index < 0) return result;
      const item = submissions[index];
      // The callback captures the submissions at search time. A newer check wins.
      if (!data.submissions.includes(item)) return { ...result, churchId: item.churchId };
      if (item.status === "failed" || item.status === "retry" || item.status === "offline") {
        recovered.push(item);
        submissions[index] = { ...item, status: "existing", churchId: result.churchId, receipt: undefined };
      }
      return result;
    });
    save({
      results, submissions, searchOutcome: results.length ? undefined : "empty",
      selectedId: results.some(result => result.id === current.selectedId) ? current.selectedId : undefined,
      ...(recovered.some(item => item.websiteVersion === current.websiteVersion) ? { website: "" } : {}),
    });
    if (recovered.length) onCreated();
  }

  // A fresh submit is the only path that can POST. Returning to the finder,
  // following a conflict and recovering a lost reply always start with a read.
  async function run(item: Submission, submit: boolean) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    const active = () => !signal.aborted && latest.current.submissions.includes(item);
    function update(changes: Partial<Submission>) {
      const current = latest.current;
      if (!current.submissions.includes(item)) return;
      item = { ...item, ...changes };
      const done = item.status === "existing" || item.status === "saved";
      save({
        submissions: current.submissions.map(entry => entry.domain === item.domain ? item : entry),
        ...(done && current.websiteVersion === item.websiteVersion ? { website: "" } : {}),
      });
    }

    let check: ChurchCheck | undefined;
    if (submit) {
      try {
        check = await checkChurchExists(item.website, "join");
        if (!active()) return;
        if (!check.exists && !check.pending) {
          const result = await createChurch({ website: item.website }, "respond-async");
          if (!active()) return;
          if ("id" in result) {
            update({ status: "saved", churchId: result.id, operationId: result.evaluation?.id });
            onCreated(result);
            return;
          }
          update(result);
          check = undefined;
        }
      } catch (error) {
        if (!active()) return;
        if (error instanceof ChurchConflict && error.check.exists) check = error.check;
        else {
          // A lost response or pending conflict needs an explicit join by website.
          check = undefined;
          update({ status: "checking" });
        }
      }
    }

    while (active()) {
      try {
        const progress = item.operationId && item.receipt
          ? await fetchChurchProgress(item.domain, item.operationId, item.receipt)
          : null;
        if (!active()) return;
        if (progress) {
          if (progress.status !== "pending") {
            update({ ...progress, receipt: undefined });
            if (progress.status === "saved") onCreated();
            return;
          }
          if (item.status !== "pending" || item.stage !== progress.stage || item.startedAt !== progress.startedAt) {
            update(progress);
          }
        } else {
          // Older snapshots and unavailable receipts still resolve by exact website.
          check ??= await checkChurchExists(item.website, "join");
          if (!active()) return;
          if (check.exists) {
            update({ status: "existing", churchId: check.churchId, receipt: undefined });
            onCreated();
            return;
          }
          if (!check.pending) {
            update({ status: "retry", receipt: undefined });
            return;
          }
          const joined = !item.receipt && check.receipt;
          if (item.status !== "pending" || item.operationId !== check.operationId || item.receipt !== check.receipt) {
            update({
              status: "pending", operationId: check.operationId, receipt: check.receipt,
              stage: undefined, startedAt: undefined,
            });
          }
          check = undefined;
          if (joined) continue;
        }
      } catch {
        if (!active()) return;
        if (item.status !== "offline") update({ status: "offline" });
      }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }

  const recover = useEffectEvent(() => {
    for (const item of latest.current.submissions) {
      if (!item.churchId && item.status !== "failed") void run(item, false);
    }
  });
  const reconnect = useEffectEvent(() => {
    for (const item of latest.current.submissions) {
      if (item.status === "offline") retry(item);
    }
  });

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    recover();
    window.addEventListener("online", reconnect);
    return () => {
      controller.abort();
      window.removeEventListener("online", reconnect);
    };
  }, []);

  function evaluate(website: string, selectedId?: string) {
    const site = discoveryWebsite(website);
    if (!site) return;
    const current = latest.current;
    const previous = current.submissions.find(entry => entry.domain === site.domain);
    if (previous && !previous.churchId && previous.status !== "retry" && previous.status !== "failed") return;
    const item: Submission = {
      website: site.url, domain: site.domain, status: "sending", candidateId: selectedId,
      websiteVersion: selectedId ? undefined : current.websiteVersion,
    };
    save({
      selectedId: selectedId ?? current.selectedId,
      submissions: [item, ...current.submissions.filter(entry => entry.domain !== item.domain)],
    });
    void run(item, true);
  }

  function retry(item: Submission) {
    const submit = item.status === "retry" || item.status === "failed";
    const replacement: Submission = submit
      ? { website: item.website, domain: item.domain, websiteVersion: item.websiteVersion, candidateId: item.candidateId, status: "sending" }
      : { ...item, status: "checking" };
    const current = latest.current;
    if (!current.submissions.includes(item)) return;
    save({ submissions: current.submissions.map(entry => entry === item ? replacement : entry) });
    void run(replacement, submit);
  }

  return {
    data, resume, storageError, discard, accept: () => setResume(false),
    editWebsite: (website: string) => save({ website, websiteVersion: latest.current.websiteVersion + 1 }),
    editLocation,
    select: (selectedId: string) => save({ selectedId }),
    searching: search.isPending,
    search: () => search.mutate({ city: data.city, state: data.state }, {
      onSuccess: showResults,
      onError: () => save({ searchOutcome: "failed" }),
    }),
    evaluate, retry,
    dismiss: (item: Submission) => save({ submissions: latest.current.submissions.filter(entry => entry !== item) }),
  };
}
