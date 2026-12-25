"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LockKeyhole, Search } from "lucide-react";

import { ChurchNotFound, fetchChurchDetail, fetchChurches } from "@/app/church-finder/api";
import { statusMessage, useChurchDiscovery } from "@/app/church-finder/use-church-discovery";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { discoveryWebsite } from "@/lib/church-evaluation/website";
import { updateUserProfile } from "../api";
import type { ProfileChurch } from "../types";

type PickerProps = {
  currentId?: string;
  onSelect: (church: ProfileChurch) => void;
};

function Listing({ church, onSelect, currentId }: { church: ProfileChurch } & Partial<PickerProps>) {
  const { id, name, city, state, website } = church;
  const location = [city, state].filter(Boolean).join(", ");
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center">
      <div className="min-w-0 grow [overflow-wrap:anywhere]">
        <p className="font-semibold">{name}</p>
        <p>{location || "Location unavailable"}</p>
        <p className="text-muted-foreground">{website}</p>
      </div>
      {onSelect && (currentId === id ? <span className="font-medium">Selected</span> : (
        <Button type="button" className="min-h-11" onClick={() => onSelect({ id, name, city, state, website })}>
          Select<span className="sr-only"> {name} {location} {website}</span>
        </Button>
      ))}
    </div>
  );
}

function DirectorySearch(props: PickerProps) {
  const [term, setTerm] = useState("");
  const summary = useRef<HTMLParagraphElement>(null);
  const search = useMutation({
    networkMode: "always",
    mutationFn: (page: number) => fetchChurches({ q: term.trim(), page, pageSize: 5 }),
  });
  const page = search.data;
  function changePage(number: number) {
    summary.current?.focus();
    search.mutate(number);
  }

  return (
    <div className="space-y-3">
      <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        if (term.trim() && !search.isPending) search.mutate(1);
      }}>
        <label htmlFor="church-search" className="font-medium">Search Church Finder</label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="church-search" type="search" autoFocus autoComplete="off" maxLength={160}
            className="min-h-11 flex-1 basis-48" placeholder="Name, city, state or website"
            value={term} onChange={event => {
              setTerm(event.target.value);
              search.reset();
            }}
          />
          <Button className="min-h-11" type="submit" disabled={!term.trim()} aria-disabled={search.isPending}>
            <Search aria-hidden="true" /> Search
          </Button>
        </div>
      </form>
      {search.isError && <p role="alert">We couldn’t load the directory. Try searching again.</p>}
      <p role="status" ref={summary} tabIndex={-1} className="scroll-mt-24 empty:hidden">
        {search.isPending ? "Searching…" : page && (page.total
          ? `${page.total} ${page.total === 1 ? "match" : "matches"} · Page ${page.page} of ${Math.ceil(page.total / page.pageSize)}`
          : "No churches found. Try another name or location.")}
      </p>
      {page && (
        <>
          <ul className="space-y-2">
            {page.items.map(item => <li key={item.id}><Listing church={item} {...props} /></li>)}
          </ul>
          {page.total > page.pageSize && (
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="min-h-11"
                disabled={page.page === 1} onClick={() => changePage(page.page - 1)}>Previous</Button>
              <Button type="button" variant="outline" className="min-h-11"
                disabled={page.page * page.pageSize >= page.total} onClick={() => changePage(page.page + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function WebsiteSuggestion(props: PickerProps) {
  const client = useQueryClient();
  const progress = useRef<HTMLParagraphElement>(null);
  const discovery = useChurchDiscovery(null, null, church => {
    if (church) client.setQueryData(["church-detail", church.id], church);
    void client.invalidateQueries({ queryKey: ["churches"] });
  });
  const { website, submissions: [item] } = discovery.data;
  const id = item?.churchId;
  const result = useQuery({
    queryKey: ["church-detail", id],
    queryFn: () => fetchChurchDetail(id!),
    enabled: Boolean(id),
    retry: false,
    networkMode: "always",
  });
  const invalid = Boolean(website.trim()) && !discoveryWebsite(website);

  // The progress message replaces the form and stays mounted as stages change.
  const submitted = Boolean(item);
  useLayoutEffect(() => {
    if (submitted) progress.current?.focus();
  }, [submitted]);

  return (
    <div className="space-y-3">
      <p>We’ll check Church Finder first. If the church is missing, we’ll evaluate its website and add a public listing. You decide whether to select it.</p>
      {!item ? (
        <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          discovery.evaluate(website);
        }}>
          <label htmlFor="church-website" className="font-medium">Church website</label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="church-website" inputMode="url" autoFocus autoComplete="off" placeholder="church.org"
              className="min-h-11 flex-1 basis-48" value={website} aria-describedby="church-website-hint"
              onChange={event => discovery.editWebsite(event.target.value)}
            />
            <Button className="min-h-11" type="submit" disabled={!website.trim() || invalid}>Check and add</Button>
          </div>
          <p id="church-website-hint" className="empty:hidden">{invalid && "Enter a website like church.org."}</p>
        </form>
      ) : (
        <>
          <p role="status" ref={progress} tabIndex={-1} className="scroll-mt-24 [overflow-wrap:anywhere]">
            {item.status !== "saved" && <strong>{item.domain} </strong>}{statusMessage(item)}
          </p>
          {(item.status === "retry" || item.status === "failed" || item.status === "offline") && (
            <Button type="button" className="min-h-11" onClick={() => {
              progress.current?.focus();
              discovery.retry(item);
            }}>
              {item.status === "offline" ? "Check again" : "Try again"}
            </Button>
          )}
          {id && (result.isError ? (
            <div role="alert">
              {result.error instanceof ChurchNotFound ? "This church is no longer listed." : (
                <>
                  We couldn’t load the listing.{" "}
                  <Button variant="link" className="min-h-11" onClick={() => result.refetch()}>Retry listing</Button>
                </>
              )}
            </div>
          ) : result.data ? <Listing church={result.data} {...props} /> : <p role="status">Loading listing…</p>)}
          <Button type="button" variant="link" className="min-h-11" onClick={() => discovery.dismiss(item)}>
            Use a different website
          </Button>
        </>
      )}
    </div>
  );
}

export type ChurchUpdate = { church: ProfileChurch | null } | { churchError: string };

export function MyChurchCard({ profileId, church, error, onUpdate }: {
  profileId: string;
  church: ProfileChurch | null;
  error?: string;
  onUpdate: (result: ChurchUpdate) => void;
}) {
  const [editor, setEditor] = useState<"search" | "website" | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  function show(next: typeof editor) {
    setEditor(next);
    setMessage("");
    if (!next) trigger.current?.focus();
  }

  async function save(next: ProfileChurch | null) {
    if (saving) return;
    setSaving(true);
    setMessage("");
    try {
      await updateUserProfile({ expectedProfileId: profileId, churchId: next?.id ?? null });
      onUpdate({ church: next });
      setEditor(null);
      setMessage(next ? `Saved ${next.name} as your church.` : "Church removed from your profile.");
      trigger.current?.focus();
    } catch (cause) {
      onUpdate({
        churchError: cause instanceof Error && !(cause instanceof TypeError || cause instanceof DOMException)
          ? cause.message : "We couldn’t confirm the change. Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  // A lost reply can hide a committed change, so allow restoring the last confirmed choice.
  const picker = { currentId: error ? undefined : church?.id, onSelect: save };
  return (
    <Card className="mx-auto mt-6 max-w-2xl">
      <CardHeader>
        <CardTitle className="font-serif text-2xl">My church</CardTitle>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
          Optional. Only you can see your choice. It won’t affect the church’s evaluation or ranking.
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {church && <Listing church={church} />}
        <div className="flex flex-wrap gap-2">
          <Button
            ref={trigger} type="button" variant="outline" className="min-h-11"
            aria-disabled={saving} aria-expanded={Boolean(editor)}
            onClick={() => { if (!saving) show(editor ? null : "search"); }}
          >
            {editor ? "Cancel" : church ? "Change church" : "Choose a church"}
          </Button>
          {(church || error) && !editor && (
            <Button type="button" className="min-h-11" variant="ghost" disabled={saving} onClick={() => save(null)}>
              Remove church
            </Button>
          )}
        </div>
        {editor && (
          <fieldset className="min-w-0 space-y-3" disabled={saving}>
            {editor === "search" ? (
              <>
                <DirectorySearch {...picker} />
                <p>Can’t find your church?{" "}
                  <Button type="button" variant="link" className="min-h-11 px-0" onClick={() => show("website")}>
                    Add its website.
                  </Button>
                </p>
              </>
            ) : (
              <>
                <WebsiteSuggestion {...picker} />
                <Button type="button" variant="outline" className="min-h-11" onClick={() => show("search")}>
                  Back to search
                </Button>
              </>
            )}
          </fieldset>
        )}
        <p role="status" className="empty:hidden [overflow-wrap:anywhere]">{saving ? "Saving…" : message}</p>
        {error && !saving && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
