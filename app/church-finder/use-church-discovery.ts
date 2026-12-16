import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { normalizeChurchWebsite, type ChurchCheck } from "@/lib/church-evaluation/website";
import type { ChurchDetail } from "@/types/church";
import { checkChurchExists, ChurchConflict, createChurch, searchChurches } from "./api";

// Store only the fields displayed in the city results.
const candidate = z.object({
  id: z.string(), name: z.string(), displayName: z.string().nullish(),
  city: z.string().optional(), state: z.string().optional(), website: z.string(),
  churchId: z.string().optional(),
});

const submission = z.object({
  website: z.string(),
  domain: z.string(),
  websiteVersion: z.number().optional(),
  operationId: z.string().optional(),
  status: z.enum(["sending", "checking", "pending", "offline", "retry", "existing", "saved"]),
  churchId: z.string().optional(),
});

const snapshot = z.object({
  website: z.string(), websiteVersion: z.number(), city: z.string(), state: z.string(),
  results: z.array(candidate), selectedId: z.string().optional(),
  submissions: z.array(submission),
});

export type Submission = z.infer<typeof submission>;
type Snapshot = z.infer<typeof snapshot>;
const empty: Snapshot = { website: "", websiteVersion: 0, city: "", state: "", results: [], submissions: [] };

function hasDraft(data: Snapshot) {
  return Boolean(data.website || data.city || data.state || data.results.length);
}

function restore(key: string) {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw) {
      const saved = snapshot.parse(JSON.parse(raw));
      for (const entry of saved.submissions) {
        if (!entry.churchId) entry.status = "checking";
      }
      return saved;
    }
  } catch { /* A blocked store or obsolete draft must not prevent a new submission. */ }
  return empty;
}

export function useChurchDiscovery(storageKey: string, missingId: string | null, onCreated: (church?: ChurchDetail) => void) {
  const [data, setData] = useState(() => restore(storageKey));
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
    mutationFn: async ({ city, state }: { city: string; state: string }) => {
      if (!city.trim()) throw new Error("City is required for search");
      const matches = await searchChurches({ city: city.trim(), state: state.trim() || undefined });
      const results = matches.flatMap(item => {
        const site = item.website && normalizeChurchWebsite(item.website);
        if (!site) return [];
        return [{
          id: item.id, name: item.name, displayName: item.displayName, website: site.url,
          city: item.address.city, state: item.address.state,
        }];
      });
      return Promise.all(results.map(async result => {
        const check = await checkChurchExists(result.website).catch(() => null);
        return { ...result, churchId: check?.exists ? check.churchId : undefined };
      }));
    },
  });

  function editLocation(changes: { city: string } | { state: string }) {
    // Detach the earlier search's completion callback as soon as its input changes.
    search.reset();
    save({ ...changes, results: [], selectedId: undefined });
  }

  // A fresh submit is the only path that can POST. Returning to the finder,
  // following a conflict and recovering a lost reply always start with a read.
  async function run(item: Submission, submit: boolean) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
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
        check = await checkChurchExists(item.website);
        if (signal.aborted) return;
        if (!check.exists && !check.pending) {
          const church = await createChurch({ website: item.website });
          if (signal.aborted) return;
          update({ status: "saved", churchId: church.id, operationId: church.evaluation?.id });
          onCreated(church);
          return;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ChurchConflict) check = error.check;
        else {
          check = undefined;
          update({ status: "checking" });
        }
      }
    }

    while (!signal.aborted && latest.current.submissions.includes(item)) {
      check ??= await checkChurchExists(item.website).catch(() => undefined);
      if (signal.aborted || !latest.current.submissions.includes(item)) return;
      if (!check) {
        update({ status: "offline" });
        return;
      }
      if (check.exists) {
        update({ status: "existing", churchId: check.churchId });
        onCreated();
        return;
      }
      if (!check.pending) {
        update({ status: "retry" });
        return;
      }
      if (item.status !== "pending" || item.operationId !== check.operationId) {
        update({ status: "pending", operationId: check.operationId });
      }
      check = undefined;
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }

  const recover = useEffectEvent(() => {
    for (const item of latest.current.submissions) {
      if (!item.churchId) void run(item, false);
    }
  });

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    recover();
    return () => controller.abort();
  }, []);

  function evaluate(website: string, selectedId?: string) {
    const site = normalizeChurchWebsite(website);
    if (!site) return;
    const current = latest.current;
    const previous = current.submissions.find(entry => entry.domain === site.domain);
    if (previous && !previous.churchId && previous.status !== "retry") return;
    const item: Submission = {
      website: site.url, domain: site.domain, status: "sending",
      websiteVersion: selectedId ? undefined : current.websiteVersion,
    };
    save({
      selectedId: selectedId ?? current.selectedId,
      submissions: [item, ...current.submissions.filter(entry => entry.domain !== item.domain && !entry.churchId)],
    });
    void run(item, true);
  }

  function retry(item: Submission) {
    const submit = item.status === "retry";
    const replacement: Submission = { ...item, status: submit ? "sending" : "checking" };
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
    searchError: search.error?.message,
    search: () => search.mutate({ city: data.city, state: data.state }, {
      onSuccess: results => save({ results, selectedId: undefined }),
    }),
    evaluate, retry,
    dismiss: (item: Submission) => save({ submissions: latest.current.submissions.filter(entry => entry !== item) }),
  };
}
