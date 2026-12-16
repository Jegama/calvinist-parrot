"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function VerifyEmailForm() {
  const { user, refresh } = useAuth();
  const params = useSearchParams();
  const userId = params.get("userId");
  const secret = params.get("secret");
  const [pending, setPending] = useState(false);
  const [verified, setVerified] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  const needsLink = !userId || !secret || invalid;

  async function confirm(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth/verification", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, secret }),
      });
      if (response.status === 400) {
        setInvalid(true);
        return;
      }
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Could not verify your email.");
      }
      setVerified(true);
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not verify your email.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto mt-10 w-full max-w-md px-4">
      <Card>
        <CardHeader><CardTitle>Verify your email</CardTitle></CardHeader>
        <CardContent className="grid min-w-0 gap-4 wrap-anywhere">
          {verified ? <p role="status">Your email has been verified.</p> : needsLink ? (
            <div className="grid gap-2">
              <p role="alert" className="text-destructive">This verification link is invalid or has expired.</p>
              <p>{user ? "Check your verification status in Profile." : "Sign in to check your status and request a new link in Profile."}</p>
            </div>
          ) : (
            <form onSubmit={confirm} className="grid gap-4">
              <p>Confirm that this email address belongs to you.</p>
              {error && <p role="alert" className="text-destructive">{error}</p>}
              <Button className="h-auto min-h-11 whitespace-normal" disabled={pending}>{pending ? "Verifying…" : "Verify email"}</Button>
            </form>
          )}
          <Link href="/profile" className="flex min-h-11 items-center underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            {needsLink && user && !user.emailVerification ? "Request a new link in Profile" : "Go to Profile"}
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

export default function VerifyEmailPage() {
  return <Suspense fallback={null}><VerifyEmailForm /></Suspense>;
}
