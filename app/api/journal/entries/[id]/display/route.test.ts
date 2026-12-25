import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const { auth, record } = vi.hoisted(() => ({ auth: vi.fn(), record: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireAuthenticatedUser: auth }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/analytics/journal-adoption", () => ({ recordFirstDisplay: record }));

const now = new Date("2027-01-04T00:00:00Z");
const user = { $id: "author", registration: "2027-01-03T20:00:00Z" };
function post(body: object, origin = "https://parrot.test") {
  return POST(new Request("https://parrot.test/api/journal/entries/test/display", {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: "test" }) });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  auth.mockResolvedValue({ user });
  record.mockResolvedValue(0);
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it("uses only the authenticated registration and server clock and never discloses entry eligibility", async () => {
  const response = await post({ visit: "return" });
  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(record).toHaveBeenCalledExactlyOnceWith({}, { id: "author", registeredAt: new Date(user.registration) }, "test", "return", now);
});

it("rejects signed-out, cross-origin, forged and content-bearing observations", async () => {
  const body = { visit: "original" };
  auth.mockResolvedValueOnce({ errorResponse: new Response(null, { status: 401 }) });
  expect((await post(body)).status).toBe(401);
  expect((await post(body, "https://other.test")).status).toBe(403);
  for (const invalid of [{ visit: "ready" }, { ...body, userId: "another" }, { ...body, text: "private" }]) {
    expect((await post(invalid)).status).toBe(400);
  }
  expect(record).not.toHaveBeenCalled();
});

it("excludes earlier accounts, missing registration times and requests at the pilot cutoff", async () => {
  for (const registration of ["2026-12-01T12:00:00Z", undefined, "unknown"]) {
    auth.mockResolvedValueOnce({ user: { ...user, registration } });
    expect((await post({ visit: "original" })).status).toBe(204);
  }
  vi.setSystemTime(new Date("2027-02-01T06:00:00Z"));
  expect((await post({ visit: "original" })).status).toBe(204);
  expect(record).not.toHaveBeenCalled();
});
