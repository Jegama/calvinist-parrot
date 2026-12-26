"use client";

import { useEffect, useRef, useState } from "react";
import NextLink from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { LogIn, UserPlus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/hooks/use-auth";
import { useHeaderConfig } from "@/components/providers/header-config-provider";
import { cn } from "@/lib/utils";

const primaryLinks = [
  { href: "/", label: "Chat" },
  { href: "/devotional", label: "Devotional" },
  { href: "/journal", label: "Journal" },
  { href: "/prayer-tracker", label: "Prayer Tracker" },
  { href: "/kids-discipleship", label: "Heritage" },
  { href: "/church-finder", label: "Church Finder" },
  { href: "/about", label: "About" },
];
const labsLinks = [
  { href: "/connect", label: "Connect to Parrot" },
  { href: "/llm-evaluation-dashboard", label: "AI Evaluation Dashboard", mobile: "AI Eval (Labs)" },
  { href: "/sermon-evaluation", label: "Sermon Evaluation", mobile: "Sermon Evaluation (Labs)" },
];

// These reading pages are reached through About, outside its URL hierarchy.
const aboutPages = ["/documentation-parrot-chat", "/documentation-parrot-qa", "/doctrinal-statement", "/privacy-policy"];
const readingPages = [
  ...aboutPages, "/about", "/devotional", "/connect", "/share/conversation", "/profile", "/parrot-qa",
  "/prayer-tracker/family-worship", "/church-finder/guide", "/church-finder/policy",
  "/kids-discipleship/framework", "/llm-evaluation-dashboard/framework",
];
const tabStyle = "group flex min-h-11 items-center rounded-(--radius-control) focus-visible:outline-2 focus-visible:outline-ring";
const tabLabelStyle = "rounded-(--radius-control) px-2 py-2 group-hover:bg-header-foreground/10 group-aria-[current]:bg-header-active group-aria-[current]:font-semibold group-aria-[current]:inset-ring group-aria-[current]:inset-ring-header-foreground/50 forced-colors:group-aria-[current]:underline @[74rem]:px-3";
const menuStyle = "min-w-0 max-w-(--radix-dropdown-menu-content-available-width) max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto overscroll-contain wrap-anywhere";

export function Header() {
  const pathname = usePathname();
  // The devotional restores its asynchronously loaded text on pagehide and
  // return. Use document navigation for its header as well as its article.
  const devotional = pathname === "/devotional";
  const Link = devotional ? "a" : NextLink;
  const prefetch = Link === "a" ? undefined : false;
  const { user, displayName, loading } = useAuth();
  const { config } = useHeaderConfig();
  const [isScrolled, setIsScrolled] = useState(false);
  const lastScrolledRef = useRef<boolean>(false);
  const headerRef = useRef<HTMLElement>(null);
  const reading = readingPages.includes(pathname) || pathname.startsWith("/sermon-evaluation/");
  // Keep the devotional header at one height so restoring a reading doesn't
  // shrink the header and trigger another browser scroll adjustment.
  const compact = devotional || (isScrolled && (config.scrollContainer !== null || reading));
  const logoSize = isScrolled ? "1.5rem" : devotional ? "2rem" : "3rem";
  const hideNavigation = isScrolled && !compact;

  function current(href: string) {
    if (pathname === href) return "page";
    if (pathname.startsWith(`${href}/`)) return "location";
    if (href === "/about" && aboutPages.includes(pathname)) return "location";
    if (href === "/" && (config.scrollContainer || pathname === "/share/conversation")) return "location";
  }

  function menuLink({ href, label }: { href: string; label: string }) {
    return (
      <DropdownMenuItem key={href} asChild>
        <Link href={href} prefetch={prefetch} aria-current={current(href)} className="min-h-11 w-full aria-[current]:underline decoration-2 underline-offset-4">
          {label}
        </Link>
      </DropdownMenuItem>
    );
  }

  const accountStyle = cn(
    "@max-[36rem]:px-2 @max-[36rem]:text-xs",
    compact || reading ? "h-11" : "max-sm:h-8",
    "aria-[current]:bg-header-active aria-[current]:font-semibold forced-colors:aria-[current]:underline",
  );

  useEffect(() => {
    const scrollTarget = config.scrollContainer ?? window;
    const handleScroll = () => {
      const scrollTop = config.scrollContainer?.scrollTop ?? window.scrollY;
      // A smaller expansion threshold avoids flicker as shrinking the header
      // enlarges the transcript and clamps its scroll position near the bottom.
      const threshold = lastScrolledRef.current ? 8 : 50;
      const scrolled = !config.disableShrinking && scrollTop > threshold;
      if (scrolled !== lastScrolledRef.current) {
        lastScrolledRef.current = scrolled;
        setIsScrolled(scrolled);
      }
    };

    scrollTarget.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => scrollTarget.removeEventListener("scroll", handleScroll);
  }, [config.disableShrinking, config.scrollContainer]);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    // Keep the fixed-height chat shell aligned throughout the header animation.
    let previousHeight: number | undefined;
    const updateHeight = (height: number) => {
      if (height === previousHeight) return;
      previousHeight = height;
      document.body.style.setProperty("--app-header-height", `${height}px`);
    };
    const observer = new ResizeObserver(([entry]) => {
      // Use the observer's layout result, avoiding a second synchronous read.
      updateHeight(entry.borderBoxSize?.[0]?.blockSize ?? header.getBoundingClientRect().height);
    });
    observer.observe(header, { box: "border-box" });
    updateHeight(header.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, []);

  return (
    <header
      ref={headerRef}
      className="app-header sticky top-0 z-50 w-full px-2 transition-all duration-700 ease-in-out motion-reduce:transition-none sm:px-4"
      style={{
        paddingTop: devotional || isScrolled ? "0.25rem" : "0.5rem",
        paddingBottom: devotional || isScrolled ? "0.25rem" : "0.5rem",
      }}
    >
      <div
        className="@container container mx-auto flex items-center justify-between gap-1 transition-all duration-700 ease-in-out motion-reduce:transition-none"
        style={{
          height: compact ? "2.5rem" : isScrolled ? "1.7rem" : "3.5rem",
        }}
      >
        {/* Left side: Logo and Navigation */}
        <div className="flex min-w-0 items-center gap-[4px] @[36rem]:gap-2">
          <Link href="/" prefetch={prefetch} className={cn("flex shrink-0 items-center gap-1 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring sm:gap-2", compact && "min-h-[44px] min-w-[44px] justify-center")}>
            <Image
              src="/Logo.png"
              alt="Calvinist Parrot"
              className="transition-[width,height] duration-700 ease-in-out motion-reduce:transition-none @max-[18rem]:max-h-[44px] @max-[18rem]:max-w-[44px]"
              style={{
                width: logoSize,
                height: logoSize,
              }}
              width={50}
              height={50}
            />
            <span
              className="app-logo hidden whitespace-nowrap transition-opacity duration-700 ease-in-out @[36rem]:block @[60rem]:hidden @[74rem]:block"
              style={
                {
                  // Keep width stable and only fade to avoid layout glitches
                  opacity: isScrolled ? 0 : 1,
                } as React.CSSProperties
              }
            >
              Calvinist Parrot
            </span>
          </Link>

          {/* Fade-out separator when scrolled */}
          <span
            className="hidden transition-opacity duration-700 ease-in-out @[21rem]:inline-block"
            style={{ opacity: hideNavigation ? 0 : 1, pointerEvents: hideNavigation ? "none" : "auto" }}
            aria-hidden={hideNavigation}
          >
            <Separator orientation="vertical" className="h-4 bg-header-foreground/25" />
          </span>

          <nav
            aria-label="Main"
            className="hidden items-center whitespace-nowrap text-sm font-medium transition-opacity duration-700 ease-in-out @[60rem]:flex"
            style={{ opacity: hideNavigation ? 0 : 1 }}
            aria-hidden={hideNavigation}
            inert={hideNavigation}
          >
            {primaryLinks.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                prefetch={prefetch}
                aria-current={current(href)}
                className={tabStyle}
              >
                <span className={tabLabelStyle}>{label}</span>
              </Link>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-current={labsLinks.some(({ href }) => current(href)) ? "location" : undefined}
                  className={tabStyle}
                >
                  <span className={tabLabelStyle}>Labs</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" collisionPadding={8} className={menuStyle}>
                {labsLinks.map(menuLink)}
              </DropdownMenuContent>
            </DropdownMenu>
          </nav>

          <nav
            aria-label="Main"
            className="transition-opacity duration-700 ease-in-out @[60rem]:hidden"
            style={{ opacity: hideNavigation ? 0 : 1 }}
            aria-hidden={hideNavigation}
            inert={hideNavigation}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="header" size="sm" className={cn("border-transparent px-2 @max-[18rem]:px-[4px]", (compact || reading) && "h-11")}>
                  More
                </Button>
              </DropdownMenuTrigger>
              {/* Fit the long menu below the sticky header even on short screens. */}
              <DropdownMenuContent side="bottom" align="start" avoidCollisions={false} collisionPadding={8} className={menuStyle}>
                {primaryLinks.map(menuLink)}
                <DropdownMenuSeparator />
                {labsLinks.map(({ href, label, mobile }) => menuLink({ href, label: mobile ?? label }))}
              </DropdownMenuContent>
            </DropdownMenu>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-[4px] @[36rem]:gap-2 @max-[18rem]:[&_button]:size-[44px]">
          {!isScrolled && <ThemeToggle />}
          {loading ? null : user ? (
            <Link
              href="/profile"
              prefetch={prefetch}
              aria-current={current("/profile")}
              aria-label={displayName ? `Profile — ${displayName}` : "Profile"}
              className={buttonVariants({
                variant: "header",
                size: hideNavigation ? "xsm" : "default",
                className: cn(accountStyle, "@max-[18rem]:px-[6px]"),
              })}
            >
              Profile
              {displayName && <span className="hidden max-w-28 truncate @[36rem]:inline">{displayName}</span>}
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                prefetch={prefetch}
                aria-current={current("/login")}
                className={buttonVariants({
                  variant: "header",
                  size: isScrolled ? "sm" : "default",
                  className: cn(accountStyle, "@max-[18rem]:size-[44px] @max-[18rem]:p-0"),
                })}
              >
                <LogIn aria-hidden="true" className="@[18rem]:hidden" />
                <span className="@max-[18rem]:sr-only">Login</span>
              </Link>
              <Link
                href="/register"
                prefetch={prefetch}
                aria-current={current("/register")}
                className={buttonVariants({
                  variant: "header",
                  size: isScrolled ? "sm" : "default",
                  className: cn(accountStyle, "@max-[18rem]:size-[44px] @max-[18rem]:p-0"),
                })}
              >
                <UserPlus aria-hidden="true" className="@[18rem]:hidden" />
                <span className="@max-[18rem]:sr-only">Register</span>
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
