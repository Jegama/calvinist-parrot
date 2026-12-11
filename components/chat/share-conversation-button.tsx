"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { sharePath } from "@/lib/share-continuation";
import { Input } from "@/components/ui/input";

const labels = {
  trigger: "Share",
  title: "Share conversation",
  accountRequired: "An account is required to create and manage share links. To keep this guest conversation, create an account in this browser or sign in with your password. Then open the conversation from your chat history to share it.",
  createAccount: "Create an account",
  signIn: "Sign in",
  description: "Anyone with the link can read, copy, and forward the questions and replies shared so far, including personal details in the text. Later messages stay private.",
  lifetime: "The link expires after 30 days. You can revoke it sooner.",
  existing: "Save this link before closing the dialog. You can get a new one by replacing it.",
  replaceHint: "Replacing the link shares a fresh snapshot. Replacing or revoking disables the old link. Readers keep any copies they have made.",
  expires: (date: string) => `Link expires ${date}.`,
  link: "Share link",
  copy: "Copy link",
  copied: "Link copied.",
  manualCopy: "The link is selected. Use your device’s copy command.",
  create: "Create link",
  created: "Link created.",
  replaced: "Link replaced.",
  regenerate: "Replace link",
  revoke: "Revoke link",
  revoked: "Link revoked.",
  loading: "Checking link status…",
  saving: "Updating link…",
  retry: "Check status again",
  readError: "We couldn’t check this link’s status.",
  writeError: "We couldn’t confirm the change. Check the link’s status before trying again.",
  conflict: "A link already exists. Check its status to replace or revoke it.",
  empty: "Add a message to this conversation before sharing it.",
};

type ShareStatus = { active: boolean; expiresAt: string | null };
type ShareAction = "create" | "regenerate" | "revoke";

function ShareControls({ chatId }: { chatId: string }) {
  const endpoint = `/api/web/chats/${encodeURIComponent(chatId)}/share`;
  const [status, setStatus] = useState<ShareStatus | null>(null);
  const [link, setLink] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  useEffect(() => {
    const controller = new AbortController();
    async function inspect() {
      try {
        const result = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (!result.ok) throw new Error();
        const inspected: ShareStatus = await result.json();
        if (!controller.signal.aborted) setStatus(inspected);
      } catch {
        if (!controller.signal.aborted) setError(labels.readError);
      }
    }
    void inspect();
    return () => controller.abort();
  }, [endpoint, reload]);

  async function change(action: ShareAction) {
    setSaving(true);
    setError("");
    setFeedback("");
    try {
      const response = await fetch(endpoint, action === "revoke"
        ? { method: "DELETE", cache: "no-store" }
        : {
          method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
      if (!response.ok) {
        setError(response.status === 409 ? labels.conflict : response.status === 422 ? labels.empty : labels.writeError);
        setStatus(null);
        setLink("");
        return;
      }
      if (action === "revoke") {
        setLink("");
        setStatus({ active: false, expiresAt: null });
        setFeedback(labels.revoked);
      } else {
        const { token, expiresAt } = await response.json();
        setLink(`${window.location.origin}${sharePath}#${token}`);
        setStatus({ active: true, expiresAt });
        setFeedback(action === "create" ? labels.created : labels.replaced);
      }
    } catch {
      setLink("");
      setStatus(null);
      setError(labels.writeError);
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setFeedback(labels.copied);
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
      setFeedback(labels.manualCopy);
    }
  }

  return (
    <>
      {error && (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" onClick={() => { setError(""); setReload(reload + 1); }}>
            {labels.retry}
          </Button>
        </div>
      )}
      {status?.active ? (
        <>
          {status.expiresAt && (
            <p className="text-sm font-medium">
              {labels.expires(new Date(status.expiresAt).toLocaleString(document.documentElement.lang || undefined, {
                dateStyle: "long", timeStyle: "short",
              }))}
            </p>
          )}
          {link && (
            <div className="min-w-0 space-y-2">
              <label htmlFor={inputId} className="text-sm font-medium">{labels.link}</label>
              <div className="flex flex-wrap gap-2">
                <Input ref={inputRef} id={inputId} value={link} readOnly autoFocus dir="ltr" autoComplete="off"
                  spellCheck={false} className="min-w-32 flex-1" onFocus={event => event.target.select()} />
                <Button type="button" disabled={saving} onClick={() => void copyLink()}>{labels.copy}</Button>
              </div>
              <p className="text-sm text-muted-foreground">{labels.existing}</p>
            </div>
          )}
          <p className="text-sm text-muted-foreground">{labels.replaceHint}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={() => void change("regenerate")}>
              {labels.regenerate}
            </Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void change("revoke")}>
              {labels.revoke}
            </Button>
          </div>
        </>
      ) : status ? (
        <>
          <p className="text-sm text-muted-foreground">{labels.lifetime}</p>
          <Button type="button" className="justify-self-start" disabled={saving} onClick={() => void change("create")}>
            {labels.create}
          </Button>
        </>
      ) : null}
      <p role="status" className="empty:sr-only text-sm text-muted-foreground">
        {saving ? labels.saving : !status && !error ? labels.loading : feedback}
      </p>
    </>
  );
}

export function ShareConversationButton({ chatId, isAuthenticated, disabled }: {
  chatId: string;
  isAuthenticated: boolean;
  disabled?: boolean;
}) {
  return (
    <Dialog key={chatId}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} aria-label={labels.title} title={labels.title}>
          <Share2 aria-hidden="true" />
          <span className="hidden sm:inline">{labels.trigger}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg">
        <DialogHeader className="text-start">
          <DialogTitle className="pe-5">{labels.title}</DialogTitle>
          <DialogDescription>{isAuthenticated ? labels.description : labels.accountRequired}</DialogDescription>
        </DialogHeader>
        {isAuthenticated ? <ShareControls chatId={chatId} /> : (
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link href="/register">{labels.createAccount}</Link></Button>
            <Button asChild variant="outline"><Link href="/login">{labels.signIn}</Link></Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
