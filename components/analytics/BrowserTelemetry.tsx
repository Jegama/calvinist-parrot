"use client";

import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { usePathname } from "next/navigation";
import { sharePath } from "@/lib/share-continuation";

export function excludePrivateLinks<T extends { url: string }>(event: T): T | null {
  const url = new URL(event.url, "https://localhost");
  if (url.searchParams.has("secret") || ["/reset-password", "/verify-email", sharePath].includes(url.pathname.replace(/\/$/, ""))) {
    return null;
  }
  return event;
}

export function BrowserTelemetry() {
  const pathname = usePathname();
  if (pathname === sharePath) return null;
  return <>
    <SpeedInsights beforeSend={excludePrivateLinks} />
    <Analytics beforeSend={excludePrivateLinks} />
  </>;
}
