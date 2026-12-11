import { expect, it } from "vitest";
import { excludePrivateLinks } from "./BrowserTelemetry";

it("drops pageviews, events, and speed metrics for account and conversation links", () => {
  for (const type of ["pageview", "event", "vital"]) {
    for (const url of ["/reset-password?userId=reader&secret=fixture", "https://parrot.example/verify-email/", "/?secret=fixture", "/share/conversation#fixture", "/share/conversation/"]) {
      expect(excludePrivateLinks({ type, url })).toBeNull();
    }
    const ordinary = { type, url: "https://parrot.example/profile" };
    expect(excludePrivateLinks(ordinary)).toBe(ordinary);
  }
});
