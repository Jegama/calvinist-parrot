"use client";

import { useRef, useState } from "react";
import { createPrayerSpace, joinPrayerSpace } from "@/app/profile/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Action = "join" | "create" | "refresh";

export function HouseholdSetup({ refresh }: { refresh: () => Promise<boolean> }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<{ action: Action; message: string } | null>(null);
  const [completed, setCompleted] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  async function submit(action: Action) {
    if (pending || (completed && action !== "refresh")) return;
    setPending(action);
    setError(null);
    try {
      if (action === "join") await joinPrayerSpace(code.trim());
      if (action === "create") await createPrayerSpace(name.trim());
      // Once the write succeeds, retry only the read until the tracker loads.
      setCompleted(true);
      await refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      if (action === "join") codeInput.current?.focus();
      if (action === "create") nameInput.current?.focus();
      setError({
        action,
        message: action === "create" ? "Couldn’t create the household. Try again."
          : message === "Invalid share code" ? "That invitation code didn’t work. Check the letters and symbols and try again."
          : message || "Couldn’t join the household. Try again.",
      });
    } finally {
      setPending(null);
    }
  }

  if (completed) {
    return (
      <Card>
        <CardContent className="space-y-4 py-6">
          <p role="status">{pending ? "Loading your household…" : "Your household is set up, but we couldn’t load it."}</p>
          {!pending && <Button className="min-h-11" onClick={() => submit("refresh")}>Reload household</Button>}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <h2 className="font-serif text-xl font-semibold">Have a household invitation?</h2>
          <p className="text-sm text-muted-foreground">Enter the code your prayer partner shared with you.</p>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit("join"); }}>
            <label className="block text-sm font-medium">
              Invitation code
              <Input ref={codeInput} required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
                className="mt-2 h-11" value={code} readOnly={!!pending}
                aria-invalid={error?.action === "join"} aria-describedby={error?.action === "join" ? "invite-error" : undefined}
                onChange={event => { setCode(event.target.value); setError(null); }} />
            </label>
            {error?.action === "join" && (
              <p id="invite-error" role="alert" className="border-l-2 border-destructive pl-2 text-sm font-medium text-card-foreground">{error.message}</p>
            )}
            <Button className="h-auto min-h-11 w-full whitespace-normal" disabled={!!pending || !code.trim()}>
              {pending === "join" ? "Joining…" : "Join with a code"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <h2 className="font-serif text-xl font-semibold">Starting a household?</h2>
          <p className="text-sm text-muted-foreground">Choose a name, then invite your prayer partner from Profile.</p>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit("create"); }}>
            <label className="block text-sm font-medium">
              Household name
              <Input ref={nameInput} required className="mt-2 h-11" value={name} readOnly={!!pending}
                aria-invalid={error?.action === "create"} aria-describedby={error?.action === "create" ? "household-error" : undefined}
                onChange={event => { setName(event.target.value); setError(null); }} />
            </label>
            {error?.action === "create" && (
              <p id="household-error" role="alert" className="border-l-2 border-destructive pl-2 text-sm font-medium text-card-foreground">{error.message}</p>
            )}
            <Button variant="outline" className="h-auto min-h-11 w-full whitespace-normal" disabled={!!pending || !name.trim()}>
              {pending === "create" ? "Creating…" : "Create a household"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
