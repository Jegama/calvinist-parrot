// app/profile/components/theological-preferences-card.tsx

"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import * as denominations from "@/lib/denominations";
import { DENOMINATION_OPTIONS } from "@/lib/denominationContent";
import type { ProfileStats } from "../types";
import { updateUserProfile } from "../api";

type TheologicalPreferencesCardProps = {
  stats: ProfileStats;
  onUpdate: (denomination: string) => void;
};

export function TheologicalPreferencesCard({ stats, onUpdate }: TheologicalPreferencesCardProps) {
  const confirmed = stats.denomination || "reformed-baptist";
  const confirmedLabel = DENOMINATION_OPTIONS.find(opt => opt.value === confirmed)?.label ?? confirmed;
  const [choice, setChoice] = useState<string | null>(null);
  const [status, setStatus] = useState<"saving" | "failed" | { saved: string } | null>(null);
  const selectedDenomination = choice ?? confirmed;
  const changed = selectedDenomination !== confirmed;
  const saving = status === "saving";
  const failed = status === "failed";
  const saved = status && typeof status === "object" && status.saved === confirmed;

  const handleSaveDenomination = async () => {
    if ((!changed && !failed) || saving) return;
    setStatus("saving");
    try {
      await updateUserProfile({ denomination: selectedDenomination });
      onUpdate(selectedDenomination);
      setChoice(null);
      setStatus({ saved: selectedDenomination });
    } catch {
      setStatus("failed");
    }
  };

  return (
    <Card className="mx-auto max-w-2xl mt-6">
      <CardHeader>
        <CardTitle className="text-2xl font-serif">Theological Preferences</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3">
          <div>
            <label htmlFor="denomination" className="block text-sm font-semibold mb-1">Denomination</label>
            <p className="text-sm text-muted-foreground">
              This helps Parrot tailor responses to your tradition&apos;s secondary doctrines (baptism, church
              governance, spiritual gifts, etc.). All responses remain anchored in the essentials we hold in common.
            </p>
          </div>

          <Select value={selectedDenomination} disabled={saving} onValueChange={value => {
            // A dropped response may hide a committed change. Even the last
            // confirmed value must remain available for an explicit save.
            setChoice(!failed && value === confirmed ? null : value);
            if (!failed) setStatus(null);
          }}>
            <SelectTrigger id="denomination" aria-describedby="denomination-status" className="min-h-11 w-full sm:w-[300px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DENOMINATION_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div id="denomination-status" className="text-sm empty:hidden">
            {failed ? (
              <p role="alert" className="status-text--warning">
                We couldn’t confirm your last save. Your last confirmed choice was {confirmedLabel}.
              </p>
            ) : (
              <p role="status" className="empty:hidden">
                {saving ? "Saving…" : changed ? `Your last confirmed choice was ${confirmedLabel}.`
                  : saved ? `Saved. Your preference is ${confirmedLabel}.` : null}
              </p>
            )}
          </div>
          <Button
            onClick={handleSaveDenomination}
            disabled={!changed && !failed && !saving}
            aria-disabled={saving}
            className="min-h-11 w-full sm:w-auto aria-disabled:cursor-wait"
          >
            {saving ? "Saving…" : failed ? "Retry save" : "Save Changes"}
          </Button>

          {selectedDenomination &&
            (() => {
              // Map hyphenated DB format to underscore export format
              const denominationKey = selectedDenomination.replace(/-/g, "_") as keyof typeof denominations;
              return (
                denominations[denominationKey] && (
                  <Accordion type="single" collapsible className="w-full">
                    <AccordionItem value="denomination-preview" className="border-none">
                      <AccordionTrigger className="text-sm font-semibold text-muted-foreground hover:no-underline py-2">
                        Doctrinal Distinctives
                      </AccordionTrigger>
                      <AccordionContent className="pt-2">
                        <div className="p-3 bg-muted/50 rounded-md text-sm space-y-2">
                          <div className="text-muted-foreground leading-relaxed">
                            <MarkdownWithBibleVerses content={denominations[denominationKey]} />
                          </div>
                          <Link
                            href="/doctrinal-statement"
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline mt-2"
                          >
                            See full doctrinal statement <ExternalLink className="h-3 w-3" />
                          </Link>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                )
              );
            })()}
        </div>
      </CardContent>
    </Card>
  );
}
