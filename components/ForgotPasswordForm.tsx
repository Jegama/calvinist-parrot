// app/components/ForgotPasswordForm.tsx

"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFormHref, type AuthContinuation } from "@/lib/mcp/auth-return";

export function ForgotPasswordForm({ continuation }: { continuation: AuthContinuation }) {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");
    setMessage("");

    try {
      const response = await fetch("/api/auth/password/recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const payload = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(payload.error || "Failed to send recovery email.");
      }

      setMessage("If an account uses that email address, you’ll receive a password reset link.");
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to request a password reset.");
    }
  };

  return (
    <form onSubmit={handleRecovery}>
      <Card className="mx-auto max-w-sm mt-10">
        <CardHeader>
          <CardTitle className="text-2xl">Forgot Password</CardTitle>
          <CardDescription>
            Enter your email to receive a password reset link
          </CardDescription>
        </CardHeader>
        <CardContent>
          {message && <p role="status" className="text-success mb-4">{message}
            {continuation === "share" && " If you reset your password in another tab, return here to sign in and continue your shared conversation."}
            {continuation === "answers" && " If you reset your password in another tab, return here to sign in and view your previous answers."}
          </p>}
          {errorMessage && <p role="alert" className="text-destructive mb-4">{errorMessage}</p>}
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="m@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full">Send Recovery Email</Button>
            <div className="mt-4 text-center text-sm">
              <Link href={authFormHref("/login", null, continuation)} className="underline">
                Back to Login
              </Link>
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
