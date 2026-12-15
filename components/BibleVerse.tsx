"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { extractText } from "@/utils/bibleUtils";
import { getBookId } from "@/utils/bookMappings";
import { parseReference, type VerseSelection } from "@/utils/parseReference";
import type { ChapterVerse, TranslationBookChapter, VerseContent } from "@/types/bible";

const chapterCache = new Map<string, Promise<TranslationBookChapter>>();

// Shared transcripts only contact the Bible service when the reader opens a reference.
export const LoadVersesOnDemand = createContext(false);

function isSupportedPart(part: string | Partial<VerseContent>) {
  if (typeof part === "string") return true;
  if (!part || typeof part !== "object") return false;
  if ("text" in part && typeof part.text !== "string") return false;
  if ("heading" in part && typeof part.heading !== "string") return false;
  return "text" in part || "heading" in part || part.lineBreak === true || Number.isInteger(part.noteId);
}

function isReadableVerse({ number, content }: ChapterVerse) {
  return Number.isInteger(number) && number > 0 && Array.isArray(content) &&
    content.every(isSupportedPart) && content.some(part => extractText(part).trim());
}

function loadChapter(bookId: string, chapter: number) {
  const url = `https://bible.helloao.org/api/BSB/${bookId}/${chapter}.json`;
  const cached = chapterCache.get(url);
  if (cached) return cached;

  const request = fetch(url)
    .then(async (response) => {
      if (!response.ok) throw new Error("Error fetching chapter");
      const data: TranslationBookChapter = await response.json();
      const rows = data?.chapter?.content;
      // Reject broken responses here so the cache cannot serve them again on retry.
      if (!Array.isArray(rows) || !rows.some(row => row?.type === "verse") ||
          rows.some(row => !row?.type || (row.type === "verse" && !isReadableVerse(row)))) {
        throw new Error("Invalid chapter data");
      }
      return data;
    })
    .catch((error) => {
      chapterCache.delete(url);
      throw error;
    });
  chapterCache.set(url, request);
  return request;
}

function includesVerse(selection: VerseSelection | undefined, number: number) {
  if (!selection) return true;
  switch (selection.type) {
    case "single": return number === selection.verse;
    case "range": return number >= selection.start && number <= selection.end;
    case "list": return selection.verses.includes(number);
  }
}

export function BibleVerse({ reference }: { reference: string }) {
  const onDemand = useContext(LoadVersesOnDemand);
  const [opened, setOpened] = useState(false);
  const canLoad = !onDemand || opened;
  const [attempt, setAttempt] = useState(0);
  const reader = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseReference(reference), [reference]);
  const [loaded, setLoaded] = useState<{ reference: string; passage: ChapterVerse[] | string | null }>();
  const bookId = parsed && getBookId(parsed.book);

  useEffect(() => {
    if (!parsed || !bookId || !canLoad) return;

    let active = true;
    loadChapter(bookId, parsed.chapter).then((data) => {
      if (!active) return;
      const verses = data.chapter.content.filter((item): item is ChapterVerse =>
        item.type === "verse" && includesVerse(parsed.verses, item.number)
      );
      setLoaded({ reference, passage: verses.length ? verses : "Verse not found" });
    }).catch(() => {
      if (active) setLoaded({ reference, passage: null });
    });
    return () => { active = false; };
  }, [bookId, parsed, reference, canLoad, attempt]);

  function retry() {
    reader.current?.focus({ preventScroll: true });
    setLoaded(undefined);
    setAttempt(previous => previous + 1);
  }

  let passage: ChapterVerse[] | string | null = "Loading...";
  if (!parsed) passage = "Invalid reference";
  else if (!bookId) passage = "Unknown book";
  else if (loaded?.reference === reference) passage = loaded.passage;

  const trigger = (
    <button type="button" className="inline cursor-pointer text-start underline underline-offset-2 focus-visible:outline-ring">
      {reference}
    </button>
  );
  const text = passage === null ? (
    <>
      <p role="status">We couldn’t load {reference}.</p>
      <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={retry}>Try again</Button>
    </>
  ) : typeof passage === "string" ? <p role="status">{passage}</p> : passage.map((verse) => (
    <p key={verse.number} className="whitespace-pre-wrap break-words">
      <span className="font-semibold text-muted-foreground">{verse.number}:</span>{" "}
      {verse.content.map(extractText).join(" ")}
    </p>
  ));

  if (!parsed || parsed.verses?.type === "single") {
    return (
      <Popover onOpenChange={setOpened}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent ref={reader} aria-label={reference} collisionPadding={12} tabIndex={0}
          className="max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) overflow-y-auto overscroll-contain">
          {text}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <Dialog onOpenChange={setOpened}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-t-xl sm:w-[calc(100%-2rem)] sm:max-w-xl [&>button]:top-2 [&>button]:right-2 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center">
        <header className="shrink-0 border-b py-4 ps-5 pe-16 sm:ps-6">
          <DialogTitle className="font-serif text-xl">{reference}</DialogTitle>
          <DialogDescription>Berean Standard Bible</DialogDescription>
        </header>
        <div ref={reader} role="region" aria-label={reference} tabIndex={0}
          className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] leading-relaxed sm:px-6">
          {text}
        </div>
      </DialogContent>
    </Dialog>
  );
}
