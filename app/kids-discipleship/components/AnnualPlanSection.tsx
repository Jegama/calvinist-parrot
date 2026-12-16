// app/kids-discipleship/components/AnnualPlanSection.tsx
// Section A: Annual Plan — The Four Elements
"use client";

import { useState, useRef, useEffect, useEffectEvent } from "react";
import { annualDraft, type AnnualPlan, useAnnualPlans } from "./planQueries";
import { JournalDraftPrompt, JournalDraftStatus, PastJournalDrafts, useJournalDraft } from "@/hooks/use-journal-draft";
import { usePlanSave } from "./usePlanSave";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Target, ChevronDown, ChevronRight, History, Plus, Save, BookOpen, ScrollText } from "lucide-react";
import { cn } from "@/lib/utils";

import { BibleVerse } from "@/components/BibleVerse";
import { useVerseValidation } from "@/hooks/use-verse-validation";

interface Props {
  userId: string;
  memberId: string;
  childName: string;
  year?: number;
  calendarYear?: number;
  scrollToAndEdit?: boolean;
  onScrollHandled?: () => void;
}

export function AnnualPlanSection({
  userId, memberId, childName,
  calendarYear = new Date().getFullYear(), year = calendarYear, scrollToAndEdit, onScrollHandled,
}: Props) {
  const fieldId = (name: keyof typeof annualDraft.shape) => year === calendarYear ? name : `${name}-${year}`;
  const [showHistory, setShowHistory] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const firstGoal = useRef<HTMLInputElement>(null);
  const handledScroll = useRef(false);

  const { data: childData, isLoading, isFetching, isError, refetch } = useAnnualPlans(userId, memberId);
  const plans = childData?.plans || [];
  const currentPlan = plans.find((p) => p.year === year);
  // The December shortcut opens a separate editor alongside this year’s plan.
  const pastPlans = year === calendarYear ? plans.filter((p) => p.year < year) : [];
  const previousYearPlan = plans.find((p) => p.year === year - 1);

  const draft = useJournalDraft({ userId, memberId, period: year, kind: "annual", schema: annualDraft });
  const { editing: isEditing, fields: formData = {}, update: setFormData } = draft;
  const mutation = usePlanSave(draft, userId, memberId, year, currentPlan);
  const waitingForTarget = scrollToAndEdit && isFetching && !currentPlan && !draft.available && !isEditing;
  const canOpen = currentPlan || (childData && !childData.receiptOnly && !isError);

  // Verse validation
  const { verseErrors, validateField, clearErrors, hasErrors } = useVerseValidation();

  // Validate verse fields when form data changes
  useEffect(() => {
    if (isEditing) {
      validateField("characterScripture", formData.characterScripture || "");
      validateField("competencyScripture", formData.competencyScripture || "");
      validateField("themeVerse", formData.themeVerse || "");
    }
  }, [formData.characterScripture, formData.competencyScripture, formData.themeVerse, isEditing, validateField]);

  const startEditing = () => {
    mutation.reset();
    clearErrors();
    draft.start(annualDraft.parse(currentPlan ?? {}), currentPlan
      ? { id: currentPlan.id, updatedAt: currentPlan.updatedAt } : null);
  };

  // A shortcut must leave an active editor or recovery prompt intact.
  const openShortcut = useEffectEvent(() => {
    cardRef.current?.focus({ preventScroll: true });
    cardRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    if (canOpen && !isEditing && !draft.available) startEditing();
    onScrollHandled?.();
  });
  useEffect(() => {
    if (!scrollToAndEdit) {
      handledScroll.current = false;
    } else if (!isLoading && !waitingForTarget && !handledScroll.current) {
      handledScroll.current = true;
      openShortcut();
    }
  }, [scrollToAndEdit, isLoading, waitingForTarget]);

  if (isLoading || waitingForTarget) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card ref={cardRef} role="region" tabIndex={-1} aria-label={`${year} annual plan for ${childName}`}
      className="scroll-mt-[calc(var(--app-header-height)+1rem)] [overflow-wrap:anywhere]">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
              <Target className="h-5 w-5 shrink-0 text-accent" />
              {year} Annual Plan for {childName}
            </CardTitle>
            <CardDescription className="mt-1">
              {currentPlan ? "Goals and practices" : "Set goals for the year ahead"}
            </CardDescription>
          </div>
          {canOpen && !isEditing && !draft.available && (
            <Button variant="outline" size="sm" onClick={startEditing}>
              {currentPlan ? "Edit" : "Create Plan"}
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {year === calendarYear && (
          <PastJournalDrafts kind="annual" userId={userId} memberId={memberId} period={year}
            schema={annualDraft} title={period => `${childName}’s ${period} plan draft`} />
        )}
        <JournalDraftPrompt draft={draft} title={`Resume ${childName}’s ${year} plan?`} />
        {isEditing ? (
          <fieldset aria-label={`${childName}’s ${year} plan`} className="min-w-0 space-y-6" disabled={mutation.isPending}>
            {!currentPlan && previousYearPlan && !draft.dirty && !draft.base && (
              <Collapsible className="space-y-3">
                <p className="text-sm">
                  Start blank or copy last year’s goals for {childName}. You can edit the copied goals before saving.
                  Your {previousYearPlan.year} plan will stay unchanged.
                </p>
                <CollapsibleTrigger asChild>
                  <Button variant="outline" className="min-h-11">
                    <History /> Preview {previousYearPlan.year} goals
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-3">
                  <AnnualPlanDetails plan={previousYearPlan} />
                  <div className="flex flex-wrap gap-2">
                    <CollapsibleTrigger asChild>
                      <Button variant="outline" className="min-h-11" onClick={() => firstGoal.current?.focus()}>
                        Start blank
                      </Button>
                    </CollapsibleTrigger>
                    <Button className="min-h-11" onClick={() => {
                      setFormData(annualDraft.parse(previousYearPlan));
                      firstGoal.current?.focus();
                    }}>
                      Carry over {previousYearPlan.year} goals
                    </Button>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
            <div className="grid gap-6 sm:grid-cols-2">
              {/* Character Focus Form - Primary (Deep Blue) */}
              <div className="flex flex-col p-5 rounded-xl border border-primary/20 bg-primary/5 shadow-xs gap-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="flex items-center justify-center w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold ring-1 ring-primary/20">1</div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-primary">Character Focus</h3>
                </div>
                
                <div className="space-y-3">
                  <div>
                    <Label htmlFor={fieldId("characterGoal")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Goal</Label>
                    <Input
                      ref={firstGoal}
                      id={fieldId("characterGoal")}
                      placeholder="e.g., Patience"
                      value={formData.characterGoal || ""}
                      onChange={(e) => setFormData({ ...formData, characterGoal: e.target.value })}
                      className="bg-input-bg font-serif text-lg font-medium"
                    />
                  </div>
                  <div>
                    <Label htmlFor={fieldId("characterScripture")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Scripture Reference</Label>
                    <Input
                      id={fieldId("characterScripture")}
                      placeholder="e.g., Ephesians 6:1"
                      value={formData.characterScripture || ""}
                      onChange={(e) => setFormData({ ...formData, characterScripture: e.target.value })}
                      className={cn("bg-input-bg", verseErrors.characterScripture && "border-destructive focus-visible:ring-destructive")}
                    />
                    {verseErrors.characterScripture && (
                      <p className="text-xs text-destructive mt-1">{verseErrors.characterScripture}</p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={fieldId("characterAction")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Observable Action</Label>
                    <Input
                      id={fieldId("characterAction")}
                      placeholder="e.g., Stopping when saying no"
                      value={formData.characterAction || ""}
                      onChange={(e) => setFormData({ ...formData, characterAction: e.target.value })}
                      className="bg-input-bg"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-muted-foreground italic pt-2 border-t border-primary/10">
                  Biblical Basis: <BibleVerse reference="2 Peter 1:5-7" /> — &ldquo;Add to your faith virtue...&rdquo;
                </p>
              </div>

              {/* Competency Focus Form - Accent (Deep Teal) */}
              <div className="flex flex-col p-5 rounded-xl border border-accent/20 bg-accent/5 shadow-xs gap-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 text-accent text-xs font-bold ring-1 ring-accent/20">2</div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-accent">Competency Focus</h3>
                </div>
                
                <div className="space-y-3">
                  <div>
                    <Label htmlFor={fieldId("competencyGoal")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Goal</Label>
                    <Input
                      id={fieldId("competencyGoal")}
                      placeholder="e.g., Sleep Schedule"
                      value={formData.competencyGoal || ""}
                      onChange={(e) => setFormData({ ...formData, competencyGoal: e.target.value })}
                      className="bg-input-bg font-serif text-lg font-medium"
                    />
                  </div>
                  <div>
                    <Label htmlFor={fieldId("competencyType")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Type</Label>
                    <Select
                      value={formData.competencyType || "PERSONAL"}
                      onValueChange={(v) => setFormData({ ...formData, competencyType: v as "PROFESSIONAL" | "PERSONAL" })}
                    >
                      <SelectTrigger id={fieldId("competencyType")} className="h-auto min-h-9 w-full whitespace-normal bg-input-bg text-left">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PERSONAL">Personal (Life/Home Skills)</SelectItem>
                        <SelectItem value="PROFESSIONAL">Professional (Career/Work Skills)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div>
                        <Label htmlFor={fieldId("competencyScripture")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Scripture Reference</Label>
                        <Input
                        id={fieldId("competencyScripture")}
                        placeholder="e.g., 1 Corinthians 14:40"
                        value={formData.competencyScripture || ""}
                        onChange={(e) => setFormData({ ...formData, competencyScripture: e.target.value })}
                        className={cn("bg-input-bg", verseErrors.competencyScripture && "border-destructive focus-visible:ring-destructive")}
                        />
                        {verseErrors.competencyScripture && (
                          <p className="text-xs text-destructive mt-1">{verseErrors.competencyScripture}</p>
                        )}
                    </div>
                    <div>
                        <Label htmlFor={fieldId("competencyAction")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Observable Action</Label>
                        <Input
                        id={fieldId("competencyAction")}
                        placeholder="e.g., Having a schedule"
                        value={formData.competencyAction || ""}
                        onChange={(e) => setFormData({ ...formData, competencyAction: e.target.value })}
                        className="bg-input-bg"
                        />
                    </div>
                  </div>
                </div>
                <p className="text-[10px] text-muted-foreground italic pt-2 border-t border-accent/10">
                  Biblical Basis: <BibleVerse reference="2 Thessalonians 3:10" /> — &ldquo;If anyone is not willing to work...&rdquo;
                </p>
              </div>
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
                {/* Blessings Form - Success (Green) */}
                <div className="flex flex-col p-5 rounded-xl border border-success/20 bg-success/5 shadow-xs gap-4">
                <div className="flex items-center gap-2 mb-2">
                    <div className="flex items-center justify-center w-6 h-6 rounded-full bg-success/10 text-success text-xs font-bold ring-1 ring-success/20">3</div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-success">Blessings</h3>
                </div>
                
                <div>
                    <Label htmlFor={fieldId("blessingsPlan")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">How will we celebrate obedience?</Label>
                    <Textarea
                    id={fieldId("blessingsPlan")}
                    placeholder="e.g., Telling him he did great and our sanity"
                    value={formData.blessingsPlan || ""}
                    onChange={(e) => setFormData({ ...formData, blessingsPlan: e.target.value })}
                    rows={3}
                    className="bg-input-bg resize-none"
                    />
                </div>
                <p className="text-[10px] text-muted-foreground italic pt-2 border-t border-success/10">
                    Biblical Basis: <BibleVerse reference="Ephesians 6:2-3" /> — &ldquo;Honor your father and mother...&rdquo;
                </p>
                </div>

                {/* Consequences Form - Destructive (Red) */}
                <div className="flex flex-col p-5 rounded-xl border border-destructive/20 bg-destructive/5 shadow-xs gap-4">
                <div className="flex items-center gap-2 mb-2">
                    <div className="flex items-center justify-center w-6 h-6 rounded-full bg-destructive/10 text-destructive text-xs font-bold ring-1 ring-destructive/20">4</div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-destructive">Consequences</h3>
                </div>
                
                <div>
                    <Label htmlFor={fieldId("consequencesPlan")} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">Response to rebellion?</Label>
                    <Textarea
                    id={fieldId("consequencesPlan")}
                    placeholder="e.g., Firm No"
                    value={formData.consequencesPlan || ""}
                    onChange={(e) => setFormData({ ...formData, consequencesPlan: e.target.value })}
                    rows={3}
                    className="bg-input-bg resize-none"
                    />
                </div>
                <p className="text-[10px] text-muted-foreground italic pt-2 border-t border-destructive/10">
                    Biblical Basis: <BibleVerse reference="Galatians 6:7" />; <BibleVerse reference="Proverbs 22:15" /> — Age-appropriate response.
                </p>
                </div>
            </div>

            {/* Theme Verse */}
            <div className="p-5 rounded-xl border bg-card/50 following-child:mt-3">
              <Label htmlFor={fieldId("themeVerse")} className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <ScrollText className="h-4 w-4" />
                Theme Verse Reference (Optional)
              </Label>
              <Input
                id={fieldId("themeVerse")}
                placeholder="e.g., Proverbs 22:6"
                value={formData.themeVerse || ""}
                onChange={(e) => setFormData({ ...formData, themeVerse: e.target.value })}
                className={cn("bg-input-bg", verseErrors.themeVerse && "border-destructive focus-visible:ring-destructive")}
              />
              {verseErrors.themeVerse && (
                <p className="text-xs text-destructive mt-1">{verseErrors.themeVerse}</p>
              )}
            </div>

            {/* Preserve the draft on close. Only explicit discard or confirmed save clears it. */}
            <div className="flex flex-col gap-2 pt-2">
              <JournalDraftStatus draft={draft} disabled={mutation.isPending} />
              {mutation.message && <p role="alert" className="text-sm text-destructive">{mutation.message}</p>}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button onClick={() => mutation.mutate()} disabled={mutation.isPending || mutation.conflict || !formData.characterGoal || !formData.competencyGoal || hasErrors} className="h-auto min-h-11 w-full whitespace-normal sm:w-auto">
                  <Save className="h-4 w-4 mr-2" />
                  {mutation.isPending ? "Saving…" : `Save ${year} plan for ${childName}`}
                </Button>
                <Button variant="outline" onClick={draft.close} className="w-full sm:w-auto">
                  {draft.dirty ? "Close" : "Cancel"}
                </Button>
              </div>
            </div>
          </fieldset>
        ) : !canOpen ? (
          <div role="alert" className="space-y-3">
            <p>{isFetching ? "Loading this plan…" : "We couldn’t load this plan."}</p>
            {isError && <Button variant="outline" onClick={() => void refetch()}>Try again</Button>}
          </div>
        ) : currentPlan ? (
          <AnnualPlanDetails plan={currentPlan} />
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Target className="h-8 w-8 mx-auto mb-3 opacity-50" />
            <p className="mb-2">No annual plan set for {year}.</p>
            <p className="text-sm max-w-md mx-auto mb-4">
              {previousYearPlan
                ? `Start a blank plan or preview ${previousYearPlan.year} goals for ${childName} before copying them.`
                : "Set aside 20–40 minutes with your spouse to prayerfully discuss and create this plan together."}
            </p>
            {!draft.available && (
              <Button variant="outline" className="mt-2" onClick={startEditing}>
                <Plus className="h-4 w-4 mr-2" />
                Create Plan
              </Button>
            )}
          </div>
        )}

        {/* History section */}
        {pastPlans.length > 0 && (
          <Collapsible open={showHistory} onOpenChange={setShowHistory}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="w-full justify-between">
                <span className="flex items-center gap-2">
                  <History className="h-4 w-4" />
                  View History ({pastPlans.length} past {pastPlans.length === 1 ? "year" : "years"})
                </span>
                {showHistory ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 mt-4">
              {pastPlans.map((plan) => (
                <div key={plan.id} className="p-4 rounded-lg bg-muted/30 border">
                  <div className="flex items-center justify-between mb-3">
                    <Badge variant="secondary">{plan.year}</Badge>
                    <span className="text-xs text-muted-foreground">Read-only</span>
                  </div>
                  <div className="grid gap-2 text-sm">
                    <p><strong>Character:</strong> {plan.characterGoal}</p>
                    <p><strong>Competency:</strong> {plan.competencyGoal}</p>
                    {plan.themeVerse && <p className="italic text-muted-foreground">{plan.themeVerse}</p>}
                  </div>
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardContent>
    </Card>
  );
}

function AnnualPlanDetails({ plan }: { plan: AnnualPlan }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-6 sm:grid-cols-2">
        {/* Character Focus - Primary (Deep Blue) */}
        <div className="flex flex-col h-full p-5 rounded-xl border border-primary/20 bg-primary/5 shadow-xs">
          <div className="flex items-center gap-2 mb-3">
            <div className="flex items-center justify-center w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold ring-1 ring-primary/20">1</div>
            <span className="text-xs font-bold uppercase tracking-wider text-primary">Character Focus</span>
          </div>
          <div className="space-y-2">
            <p className="text-xl font-serif font-bold text-foreground">{plan.characterGoal}</p>
            {plan.characterScripture && (
              <div className="flex items-start gap-2 text-sm text-muted-foreground">
                <BookOpen className="h-4 w-4 mt-0.5 shrink-0" />
                <BibleVerse reference={plan.characterScripture} />
              </div>
            )}
            {plan.characterAction && (
              <p className="text-sm border-t border-primary/10 pt-2 mt-2">{plan.characterAction}</p>
            )}
          </div>
        </div>

        {/* Competency Focus - Accent (Deep Teal) */}
        <div className="flex flex-col h-full p-5 rounded-xl border border-accent/20 bg-accent/5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-6 h-6 rounded-full bg-accent/10 text-accent text-xs font-bold ring-1 ring-accent/20">2</div>
              <span className="text-xs font-bold uppercase tracking-wider text-accent">Competency Focus</span>
            </div>
            <Badge variant="outline" className="text-[10px] min-h-5 px-1.5 border-accent/20 text-accent">
              {plan.competencyType === "PERSONAL" ? "Personal" : "Professional"}
            </Badge>
          </div>
          <div className="space-y-2">
            <p className="text-xl font-serif font-bold text-foreground">{plan.competencyGoal}</p>
            {plan.competencyScripture && (
              <div className="flex items-start gap-2 text-sm text-muted-foreground">
                <BookOpen className="h-4 w-4 mt-0.5 shrink-0" />
                <BibleVerse reference={plan.competencyScripture} />
              </div>
            )}
            {plan.competencyAction && (
              <p className="text-sm border-t border-accent/10 pt-2 mt-2">{plan.competencyAction}</p>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        {/* Blessings - Success (Green) */}
        {plan.blessingsPlan && (
          <div className="flex flex-col h-full p-5 rounded-xl border border-success/20 bg-success/5 shadow-xs">
            <div className="flex items-center gap-2 mb-3">
              <div className="flex items-center justify-center w-6 h-6 rounded-full bg-success/10 text-success text-xs font-bold ring-1 ring-success/20">3</div>
              <span className="text-xs font-bold uppercase tracking-wider text-success">Blessings</span>
            </div>
            <p className="text-sm leading-relaxed">{plan.blessingsPlan}</p>
          </div>
        )}

        {/* Consequences - Destructive (Red) or Warning (Gold)? Using Destructive/Orange for correction */}
        {plan.consequencesPlan && (
          <div className="flex flex-col h-full p-5 rounded-xl border border-destructive/20 bg-destructive/5 shadow-xs">
            <div className="flex items-center gap-2 mb-3">
              <div className="flex items-center justify-center w-6 h-6 rounded-full bg-destructive/10 text-destructive text-xs font-bold ring-1 ring-destructive/20">4</div>
              <span className="text-xs font-bold uppercase tracking-wider text-destructive">Consequences</span>
            </div>
            <p className="text-sm leading-relaxed">{plan.consequencesPlan}</p>
          </div>
        )}
      </div>

      {plan.themeVerse && (
        <div className="p-6 rounded-xl bg-card border shadow-xs">
          <div className="flex items-center gap-2 mb-3 text-muted-foreground">
            <BookOpen className="h-4 w-4" />
            <span className="text-xs font-bold uppercase tracking-wider">Theme Verse</span>
          </div>
          <div className="pl-4 border-l-2 border-primary/30">
            <BibleVerse reference={plan.themeVerse} />
          </div>
        </div>
      )}
    </div>
  );
}
