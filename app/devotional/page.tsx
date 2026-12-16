// app/devotional/page.tsx

"use client";

import React, { useEffect, useLayoutEffect, useState, useRef } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MarkdownWithBibleVerses } from '@/components/MarkdownWithBibleVerses';
import { BibleVerseText } from '@/components/BibleVerseText';

import { observeDevotionalReading } from './reading-time';

interface DevotionalData {
    readingId?: string;
    bible_verse: string;
    title: string;
    devotional: string;
}

export default function DevotionalPage() {
    const [data, setData] = useState<DevotionalData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const hasFetched = useRef(false);
    const initialScroll = useRef(0);
    const verse = useRef<HTMLDivElement>(null);

    useEffect(() => {
        // Prevent double-fetch in dev mode (React Strict Mode)
        if (hasFetched.current) return;
        hasFetched.current = true;
        initialScroll.current = window.scrollY;

        async function getDevotional() {
            try {
                const res = await fetch("/api/devotional-generation");
                const json = await res.json();
                
                if (json.error) {
                    setError(json.error);
                } else {
                    setData({
                        readingId: json.readingId,
                        bible_verse: json.bible_verse,
                        title: json.title,
                        devotional: json.devotional,
                    });
                }
            } catch (err) {
                setError(err instanceof Error ? err.message : 'An error occurred');
            } finally {
                setIsLoading(false);
            }
        }

        getDevotional();
    }, []);

    useEffect(() => {
        if (data?.devotional) return observeDevotionalReading(data.readingId);
    }, [data]);

    useLayoutEffect(() => {
        const passage = verse.current;
        const readingId = data?.readingId;
        if (!passage || !readingId) return;

        let frame = 0;
        let pendingVerse: MutationObserver | undefined;
        const header = document.querySelector("header.app-header");
        const readingEdge = () => header?.getBoundingClientRect().bottom ?? 0;
        const restore = (back: boolean, start: number) => {
            const { devotionalPosition: saved, ...state } = window.history.state ?? {};
            if (!saved) return;
            window.history.replaceState(state, "");
            if (!back || saved.readingId !== readingId || window.scrollY !== start) return;

            const alignText = () => {
                const { top, height } = passage.getBoundingClientRect();
                let target = saved.y;
                if (saved.verseHeight != null) {
                    // A change in verse height moves only the text below it.
                    target += height - saved.verseHeight;
                } else {
                    // If the placeholder is too short to reach the saved line,
                    // keep it visible so the browser anchors to the verse.
                    const verseStart = window.scrollY + top - readingEdge();
                    if (target >= verseStart + height) target = verseStart;
                }
                window.scrollTo({ top: Math.max(0, target), behavior: "instant" });
            };
            alignText();
            const restored = window.scrollY;
            if (saved.verseHeight == null && restored === saved.y) return;
            // Recheck once when the verse arrives unless the reader has moved.
            pendingVerse = new MutationObserver(() => {
                pendingVerse?.disconnect();
                if (window.scrollY === restored) alignText();
            });
            pendingVerse.observe(passage, { childList: true, characterData: true, subtree: true });
        };

        const currentPosition = () => {
            const { bottom, height } = passage.getBoundingClientRect();
            return { readingId, y: window.scrollY, verseHeight: bottom <= readingEdge() ? height : undefined };
        };
        // The account provider can hide the body before pagehide reaches
        // this listener, making both scroll and height read as zero.
        let devotionalPosition = currentPosition();
        const measure = () => {
            if (!document.body.hidden) devotionalPosition = currentPosition();
        };
        const remember = () => {
            pendingVerse?.disconnect();
            measure();
            if (devotionalPosition.y <= 0) return;
            window.history.replaceState({ ...window.history.state, devotionalPosition }, "");
        };
        const resume = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            const start = window.scrollY;
            frame = requestAnimationFrame(() => restore(true, start));
        };
        const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        restore(navigation?.type === "back_forward", initialScroll.current);
        window.addEventListener("scroll", measure, { passive: true });
        window.addEventListener("click", measure, true);
        window.addEventListener("pagehide", remember, true);
        window.addEventListener("pageshow", resume);
        return () => {
            cancelAnimationFrame(frame);
            pendingVerse?.disconnect();
            window.removeEventListener("scroll", measure);
            window.removeEventListener("click", measure, true);
            window.removeEventListener("pagehide", remember, true);
            window.removeEventListener("pageshow", resume);
        };
    }, [data]);

    if (error) {
        return (
            <Card className="max-w-2xl mx-auto mt-8 mb-8">
                <CardContent className="pt-6">
                    <p className="text-destructive">Error: {error}</p>
                </CardContent>
            </Card>
        );
    }

    if (isLoading || !data) {
        return (
            <Card className="max-w-2xl mx-auto mt-8 mb-8">
                <CardHeader>
                    <p className="text-lg text-muted-foreground">Loading today&apos;s devotional...</p>
                    <Skeleton className="h-8 w-3/4" />
                </CardHeader>
                <CardContent className="space-y-4">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-5/6" />
                    <div className="pt-4 space-y-3">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-4/5" />
                    </div>
                    <div className="pt-4 space-y-3">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-3/4" />
                    </div>
                </CardContent>
            </Card>
        );
    }

    const { bible_verse, title, devotional } = data;

    return (
        <Card className="max-w-2xl mx-auto mt-8 mb-8">
            <CardHeader>
                <CardTitle className="text-2xl font-bold">{title}</CardTitle>
            </CardHeader>
            <CardContent>
                <div ref={verse}><BibleVerseText reference={bible_verse} /></div>
                <p> - {bible_verse} (BSB)</p>
                <br />
                <MarkdownWithBibleVerses content={devotional} />
            </CardContent>
        </Card>
    );
}
