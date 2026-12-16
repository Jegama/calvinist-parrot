// app/profile/components/previous-questions-card.tsx

"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";
import { isAnswersVisit } from "@/lib/mcp/auth-return";
import type { Question } from "../types";

type PreviousQuestionsCardProps = {
  questions: Question[];
};

export function PreviousQuestionsCard({
  questions,
}: PreviousQuestionsCardProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const visited = useRef(false);
  useEffect(() => {
    // The archive arrives after the browser's initial fragment navigation.
    if (visited.current || !isAnswersVisit() || !heading.current) return;
    visited.current = true;
    heading.current.focus({ preventScroll: true });
    heading.current.scrollIntoView?.({ block: "start" });
  }, []);

  return (
    <Card className="mx-auto my-8 max-w-2xl [overflow-wrap:anywhere]">
      <CardHeader>
        <CardTitle className="text-2xl font-serif">
          <h2 ref={heading} id="previous-questions" tabIndex={-1}
            className="scroll-mt-[calc(var(--app-header-height)+1rem)]">Your Previous Questions</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {questions.length === 0 ? (
          <div className="space-y-3">
            <p>You have no saved answers from Counsel of Three.</p>
            <Button asChild variant="outline" className="h-auto min-h-11 whitespace-normal text-center">
              <Link href="/">Open Parrot chat</Link>
            </Button>
          </div>
        ) : (
          <Accordion type="single" collapsible>
            {questions.map((question) => (
              <AccordionItem key={question.id} value={`question-${question.id}`}>
                <AccordionTrigger>{question.question}</AccordionTrigger>
                <AccordionContent>
                  <MarkdownWithBibleVerses content={question.reviewed_answer} />
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        )}
      </CardContent>
    </Card>
  );
}
