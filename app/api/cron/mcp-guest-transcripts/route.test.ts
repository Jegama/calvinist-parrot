import { afterEach, expect, it, vi } from "vitest";
import { deleteExpiredGuestChats, MCP_GUEST_CLEANUP_BATCH_SIZE } from "@/lib/mcp/retention";
import { GET } from "./route";

vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/mcp/retention", async original => ({
  ...await original<typeof import("@/lib/mcp/retention")>(), deleteExpiredGuestChats: vi.fn(),
}));

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

function sweep(secret: string) {
  return GET(new Request("https://parrot.invalid/api/cron/mcp-guest-transcripts", {
    headers: { authorization: `Bearer ${secret}` },
  }));
}

it("only allows a configured cron secret to start deletion", async () => {
  vi.stubEnv("CRON_SECRET", undefined);
  expect((await sweep("undefined")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "fixture");
  expect((await sweep("wrong")).status).toBe(401);
  expect(deleteExpiredGuestChats).not.toHaveBeenCalled();
});

it("drains full batches and reports only a count", async () => {
  vi.stubEnv("CRON_SECRET", "fixture");
  vi.mocked(deleteExpiredGuestChats).mockResolvedValueOnce(MCP_GUEST_CLEANUP_BATCH_SIZE).mockResolvedValueOnce(3);
  const response = await sweep("fixture");
  expect(await response.json()).toEqual({ deleted: MCP_GUEST_CLEANUP_BATCH_SIZE + 3 });
  expect(deleteExpiredGuestChats).toHaveBeenCalledTimes(2);
});
