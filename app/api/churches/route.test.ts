import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizedCore, rawEvaluation } from "@/tests/fixtures/church-evaluation";
import { ChurchEvaluationTimeoutError } from "@/lib/church-evaluation/runtime";

const mocks = vi.hoisted(() => {
  const transactionClient = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    churchSubmissionProgress: { create: vi.fn() },
    church: {
      update: vi.fn(),
      create: vi.fn(),
    },
    churchAddress: {
      deleteMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    churchServiceTime: {
      deleteMany: vi.fn(),
      create: vi.fn(),
    },
    churchEvaluation: {
      create: vi.fn(),
    },
  };

  return {
    after: vi.fn(),
    afterCallbacks: [] as Array<() => Promise<void>>,
    extractChurchEvaluation: vi.fn(),
    geocodeAddress: vi.fn(),
    postProcessEvaluation: vi.fn(),
    mapChurchToDetail: vi.fn(),
    transactionClient,
    prisma: {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(),
      churchSubmission: { deleteMany: vi.fn() },
      church: {
        findUnique: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  };
});

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: mocks.after,
  };
});

vi.mock("@/lib/prisma", () => ({
  default: mocks.prisma,
}));

vi.mock("@/lib/churchMapper", () => ({
  mapChurchToDetail: mocks.mapChurchToDetail,
  mapChurchToListItem: vi.fn(),
}));

vi.mock("@/utils/churchEvaluation", () => ({
  extractChurchEvaluation: mocks.extractChurchEvaluation,
  geocodeAddress: mocks.geocodeAddress,
  postProcessEvaluation: mocks.postProcessEvaluation,
  toCoreDoctrineStatusEnum: (value: string) => value.toUpperCase(),
  toEvaluationStatusEnum: (value: string) => value.toUpperCase(),
}));

vi.mock("@/lib/auth", () => ({
  getAuthenticatedUser: vi.fn(),
}));

vi.mock("@/lib/admin", () => ({
  isServerAdminUser: vi.fn(() => true),
}));

import { maxDuration, POST } from "./route";
import { POST as webPost } from "@/app/api/web/churches/route";
import { GET as readSavedChurch } from "./[id]/route";

const persistedChurch = {
  id: "church-1",
  addresses: [{
    id: "address-1",
    street1: "1 Church Way",
    city: "Austin",
    state: "TX",
    postCode: "78701",
  }],
  serviceTimes: [],
  evaluations: [],
};

describe("POST /api/churches", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("GEOAPIFY_API_KEY", "fixture");
    mocks.afterCallbacks.length = 0;
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.after.mockImplementation((callback: () => Promise<void>) => {
      mocks.afterCallbacks.push(callback);
    });
    mocks.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.transactionClient) => unknown) =>
        callback(mocks.transactionClient),
    );
    mocks.prisma.$executeRaw.mockResolvedValue(1);
    mocks.prisma.$queryRaw.mockResolvedValue([]);
    mocks.prisma.churchSubmission.deleteMany.mockResolvedValue({ count: 1 });
    mocks.prisma.church.findUnique.mockResolvedValue(persistedChurch);
    mocks.transactionClient.$queryRaw.mockReset().mockResolvedValueOnce([{ startedAt: new Date() }]).mockResolvedValue([]);
    mocks.transactionClient.$executeRaw.mockResolvedValue(1);
    mocks.transactionClient.churchSubmissionProgress.create.mockResolvedValue({
      startedAt: new Date(), receipt: "fixture",
    });
    mocks.transactionClient.church.create.mockResolvedValue({ id: "church-1" });
    mocks.transactionClient.churchAddress.create.mockResolvedValue(persistedChurch.addresses[0]);
    mocks.extractChurchEvaluation.mockResolvedValue(rawEvaluation);
    mocks.postProcessEvaluation.mockReturnValue({
      normalizedCore,
      badges: ["📜 Reformed"],
      coverageRatio: 1,
      coreOnSiteCount: 10,
      status: "recommended",
    });
    mocks.mapChurchToDetail.mockReturnValue({
      id: "church-1",
      name: "Example Church",
    });
    mocks.geocodeAddress.mockResolvedValue({
      latitude: 30.2672,
      longitude: -97.7431,
    });
  });

  it.each([
    ["public_api", POST], ["web", webPost],
  ] as const)("retains the %s evaluation origin through a saved detail read and background geocoding", async (channel, submit) => {
    const response = await submit(new Request("http://localhost/api/churches", {
      method: "POST",
      body: JSON.stringify({ website: "https://example.church", channel: "mcp" }),
      headers: { "content-type": "application/json" },
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      id: "church-1",
      name: "Example Church",
    });
    const { operation } = mocks.extractChurchEvaluation.mock.calls[0][1];
    expect(operation).toMatchObject({ operationId: expect.any(String), channel });
    expect(mocks.transactionClient.churchEvaluation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        churchId: "church-1", id: operation.operationId, channel, usageEnvironment: expect.any(String), expectedUsageAttempts: 1,
        rawEvaluation: expect.objectContaining({
          metadata: expect.objectContaining({
            model: "gemini-3.6-flash",
            prompt_version: "2026-07-28",
          }),
        }),
      }),
    });
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.geocodeAddress).not.toHaveBeenCalled();

    // A saved detail read through an MCP fixture executes the same read-only
    // handler, while the paid job keeps the original server entry channel.
    const saved = await readSavedChurch(new Request("http://localhost/mcp/churches/church-1"),
      { params: Promise.resolve({ id: "church-1" }) });
    expect(saved.status).toBe(200);
    expect(mocks.extractChurchEvaluation).toHaveBeenCalledTimes(1);
    expect(mocks.transactionClient.churchEvaluation.create).toHaveBeenCalledTimes(1);

    await mocks.afterCallbacks[0]();

    expect(mocks.geocodeAddress).toHaveBeenCalledExactlyOnceWith(
      persistedChurch.addresses[0], expect.any(AbortSignal),
      { operationId: operation.operationId, feature: "church", stage: "geocode", channel },
    );
    expect(mocks.transactionClient.churchAddress.update).toHaveBeenCalledWith({
      where: { id: "address-1" },
      data: {
        latitude: 30.2672,
        longitude: -97.7431,
      },
    });
  });

  it("returns an existing church without starting another evaluation", async () => {
    mocks.transactionClient.$queryRaw.mockResolvedValueOnce([{ id: "church-1", website: "https://example.church/" }]);
    const response = await webPost(new Request("http://localhost/api/web/churches", {
      method: "POST",
      body: JSON.stringify({ website: "https://example.church" }),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ exists: true, churchId: "church-1" });
    expect(mocks.transactionClient.$executeRaw).toHaveBeenCalledOnce();
    expect(mocks.transactionClient.churchSubmissionProgress.create).not.toHaveBeenCalled();
    expect(mocks.extractChurchEvaluation).not.toHaveBeenCalled();
    expect(mocks.transactionClient.churchEvaluation.create).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("returns a controlled timeout before the platform ceiling", async () => {
    mocks.extractChurchEvaluation.mockRejectedValue(
      new ChurchEvaluationTimeoutError("gemini_core_doctrines", 55_000),
    );

    const response = await POST(new Request("http://localhost/api/churches", {
      method: "POST",
      body: JSON.stringify({ website: "https://example.church" }),
      headers: { "content-type": "application/json" },
    }));

    expect(response.status).toBe(504);
    const { operation } = mocks.extractChurchEvaluation.mock.calls[0][1];
    expect(mocks.prisma.churchSubmission.deleteMany).toHaveBeenCalledWith({
      where: { domain: "example.church", operationId: operation.operationId },
    });
    await expect(response.json()).resolves.toEqual({
      error:
        "Church evaluation timed out while waiting for an upstream service. Please try again.",
      code: "CHURCH_EVALUATION_TIMEOUT",
      stage: "gemini_core_doctrines",
    });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("configures a five-minute route duration", () => {
    expect(maxDuration).toBe(300);
  });

  it("keeps a public request synchronous and redacts unexpected upstream errors", async () => {
    mocks.extractChurchEvaluation.mockRejectedValueOnce(new Error("private provider message"));
    const response = await POST(new Request("http://localhost/api/churches", {
      method: "POST", body: JSON.stringify({ website: "example.church" }),
      headers: { Prefer: "respond-async" },
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unable to evaluate church at this time" });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("releases the claim if scheduling fails before acceptance", async () => {
    mocks.after.mockImplementationOnce(() => { throw new Error("private runtime failure"); });
    const response = await webPost(new Request("http://localhost/api/web/churches", {
      method: "POST", body: JSON.stringify({ website: "example.church" }),
      headers: { Prefer: "respond-async" },
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Unable to start church evaluation" });
    expect(mocks.prisma.churchSubmission.deleteMany).toHaveBeenCalledOnce();
    expect(mocks.extractChurchEvaluation).not.toHaveBeenCalled();
  });
});
