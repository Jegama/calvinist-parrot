import { expect, it, vi } from "vitest";
import { consumeMcpCallerLimit } from "./limits";

const { countRequest } = vi.hoisted(() => ({ countRequest: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { $executeRaw: countRequest } }));

it("reports when the caller rate limit store is unavailable", async () => {
  countRequest.mockRejectedValue(new Error("offline"));
  await expect(consumeMcpCallerLimit("fixture", "guest_chat")).rejects.toMatchObject({ status: 503 });
});

it("returns a guest-only quota message while direct calls can offer sign-in", async () => {
  countRequest.mockResolvedValue(0);
  await expect(consumeMcpCallerLimit("same-network", "guest_chat", true)).rejects.toThrow(
    /^This network reached its hourly guest chat limit. Try again next hour\.$/,
  );
  await expect(consumeMcpCallerLimit("same-network", "guest_chat")).rejects.toThrow("Connect a Parrot account");
});
