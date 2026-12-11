import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it } from "vitest";
import nextConfig from "../next.config.mjs";

it.each([
  "/share/conversation",
  "/share/conversation?continue=1",
  "/api/web/shared/read",
  "/api/web/shared/continue",
  "/api/web/chats/example/share",
])("keeps %s out of search results and shared caches", async path => {
  const response = await unstable_getResponseFromNextConfig({
    url: new URL(path, "https://parrot.example").href,
    nextConfig,
  });
  expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
});
