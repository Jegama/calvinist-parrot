"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { siteMetadata } from "@/lib/seo";

// The origin stays fixed for the life of a document. Static pages use the
// canonical origin until hydration supplies the actual deployment's origin.
const subscribe = () => () => {};
const browserOrigin = () => window.location.origin;
const staticOrigin = () => new URL(siteMetadata.metadataBase!).origin;

export function MarkdownLink({ href, id, children, "aria-label": label, "aria-describedby": description }: ComponentProps<"a">) {
  const origin = useSyncExternalStore(subscribe, browserOrigin, staticOrigin);
  let external = false;
  try {
    external = !!href && new URL(href, origin).origin !== origin;
  } catch {
    return <>{children}</>;
  }

  return (
    <a href={href} id={id} aria-label={label} aria-describedby={description}
      className="scroll-mt-[calc(var(--app-header-height)+0.5rem)] wrap-anywhere underline hover:decoration-2 focus-visible:outline-2 focus-visible:outline-current"
      target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>
      {children}
    </a>
  );
}

// Transcript position tracking uses the pre itself as the clipping viewport.
export function MarkdownScroller({ as: Element, label, children, className }: {
  as: "div" | "pre"; label: string; children: ReactNode; className: string;
}) {
  const region = useRef<HTMLElement | null>(null);
  const [scrollable, setScrollable] = useState(true);

  useLayoutEffect(() => {
    const element = region.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setScrollable(element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight);
    });
    // Observe both the reading column and changes to its contents (including zoom).
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return (
    <Element ref={(element: HTMLElement | null) => { region.current = element; }} role={scrollable ? "region" : undefined}
      aria-label={scrollable ? label : undefined} tabIndex={scrollable ? 0 : undefined}
      className={`min-w-0 max-w-full scroll-mt-[calc(var(--app-header-height)+0.5rem)] overflow-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${className}`}>
      {children}
    </Element>
  );
}
