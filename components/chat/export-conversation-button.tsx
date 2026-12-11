"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTurn } from "@/lib/chat-turns";

const labels = {
  download: "Download Word document",
  busy: "Preparing Word document…",
  success: "Word document ready to download.",
  error: "Couldn’t download the Word document. Try again.",
};

export function ExportConversationButton({ turns, title, disabled }: {
  turns: readonly ChatTurn[];
  title: string;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "busy" | "success" | "error">("idle");

  async function download() {
    setStatus("busy");
    try {
      const { conversationDocx } = await import("@/lib/chat-docx");
      const blob = await conversationDocx(turns, title, window.location.origin);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "conversation.docx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("success");
    } catch {
      setStatus("error");
    }
  }

  return (
    <div className="relative shrink-0">
      <Button
        type="button" variant="ghost" size="sm" className="min-h-10"
        disabled={disabled || !turns.length || status === "busy"}
        aria-label={status === "busy" ? labels.busy : labels.download}
        title={labels.download}
        onClick={download}
      >
        <Download aria-hidden="true" />
        <span className="hidden sm:inline">{status === "busy" ? labels.busy : labels.download}</span>
      </Button>
      <span role="status" className={status === "error"
        ? "absolute end-0 top-full w-48 rounded-md border bg-card p-2 text-sm text-destructive shadow-sm"
        : "sr-only"}>
        {status !== "idle" && labels[status]}
      </span>
    </div>
  );
}
