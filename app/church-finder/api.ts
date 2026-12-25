import { z } from "zod";
import { normalizeChurchWebsite, type ChurchCheck } from "@/lib/church-evaluation/website";
import type { ChurchDetail, ChurchListResponse, ChurchMetaResponse, ChurchSearchResult } from "@/types/church";

export type ChurchFilters = {
  page?: number;
  pageSize?: number;
  q?: string;
  state?: string | null;
  city?: string | null;
  denomination?: string | null;
  confessional?: "true" | "false" | null;
  status?:
  | "historic_reformed"
  | "recommended"
  | "biblically_sound_with_differences"
  | "limited_information"
  | "not_endorsed"
  | "exclude_red_flag_and_limited"
  | null;
};

function buildQuery(params: ChurchFilters): string {
  const searchParams = new URLSearchParams();
  if (params.page && params.page > 1) searchParams.set("page", String(params.page));
  if (params.pageSize && params.pageSize > 0) searchParams.set("pageSize", String(params.pageSize));
  if (params.q) searchParams.set("q", params.q);
  if (params.state) searchParams.set("state", params.state);
  if (params.city) searchParams.set("city", params.city);
  if (params.denomination) searchParams.set("denomination", params.denomination);
  if (params.confessional) searchParams.set("confessional", params.confessional);
  if (params.status) searchParams.set("status", params.status);
  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

const directoryPage = z.object({
  page: z.int().positive(),
  pageSize: z.int().positive(),
  total: z.int().nonnegative(),
  items: z.array(z.object({
    id: z.string().min(1), name: z.string(), website: z.string(),
    city: z.string().nullable(), state: z.string().nullable(),
    latitude: z.number().nullable(), longitude: z.number().nullable(),
    confessionAdopted: z.boolean(), coverageRatio: z.number().nullable(),
    status: z.enum(["recommended", "biblically_sound_with_differences", "limited_information", "not_endorsed"]).nullable(),
    denomination: z.object({ label: z.string().nullable(), confidence: z.number().nullable(), signals: z.array(z.string()) }),
    badges: z.array(z.string()),
    serviceTimes: z.array(z.object({ id: z.string(), label: z.string() })),
  })),
});

async function fetchChurchPage(filters: ChurchFilters, page: number): Promise<ChurchListResponse> {
  const response = await fetch(`/api/churches${buildQuery({ ...filters, page })}`, { cache: "no-store" });

  if (!response.ok) {
    throw new Error("Failed to load churches");
  }

  const result = directoryPage.parse(await response.json());
  const remaining = Math.max(0, result.total - (page - 1) * result.pageSize);
  if (result.page !== page || result.items.length !== Math.min(result.pageSize, remaining)) {
    throw new Error("Incomplete church directory page");
  }
  return result;
}

export async function fetchChurches(
  filters: ChurchFilters = {},
  options: { fetchAll?: boolean } = {}
): Promise<ChurchListResponse> {
  const { fetchAll = false } = options;
  const firstPageNumber = filters.page ?? 1;
  const baseFilters = { ...filters };

  const first = await fetchChurchPage(baseFilters, firstPageNumber);

  if (!fetchAll || first.total <= first.items.length) {
    return first;
  }

  const totalPages = Math.ceil(first.total / first.pageSize);
  if (totalPages <= firstPageNumber) {
    return first;
  }

  const remaining = await Promise.all(
    Array.from({ length: totalPages - firstPageNumber }, (_, index) =>
      fetchChurchPage(baseFilters, firstPageNumber + index + 1)
    )
  );
  if (remaining.some(page => page.total !== first.total || page.pageSize !== first.pageSize)) {
    throw new Error("Church directory changed while loading");
  }

  const combinedItems = remaining.reduce<ChurchListResponse["items"]>(
    (acc, pageResult) => acc.concat(pageResult.items),
    [...first.items]
  );

  return {
    ...first,
    page: 1,
    pageSize: combinedItems.length,
    items: combinedItems,
  };
}

export class ChurchNotFound extends Error {}

export async function fetchChurchDetail(id: string): Promise<ChurchDetail> {
  const response = await fetch(`/api/churches/${id}`, { cache: "no-store" });
  if (response.status === 404) throw new ChurchNotFound("Church not found");
  if (!response.ok) {
    throw new Error("Failed to load church details");
  }
  return (await response.json()) as ChurchDetail;
}

export async function fetchChurchMeta(): Promise<ChurchMetaResponse> {
  const response = await fetch(`/api/churches/meta`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Unable to load filter metadata");
  }
  return (await response.json()) as ChurchMetaResponse;
}

export async function searchChurches(params: {
  city: string;
  state?: string;
  country?: string;
}): Promise<ChurchSearchResult[]> {
  const searchParams = new URLSearchParams();
  searchParams.set("city", params.city);
  if (params.state) searchParams.set("state", params.state);
  if (params.country) searchParams.set("country", params.country);

  const response = await fetch(`/api/churches/search?${searchParams.toString()}`, {
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Search failed");
  }

  return (await response.json()) as ChurchSearchResult[];
}

const listing = z.object({ exists: z.literal(true), churchId: z.string().trim().min(1) });
const pending = z.object({
  exists: z.literal(false), pending: z.literal(true),
  operationId: z.string().trim().min(1), receipt: z.uuidv4().optional(),
});
const conflict = z.union([listing, pending]);
const checkResult = z.union([conflict, z.object({ exists: z.literal(false), pending: z.literal(false).optional() })]);

export async function checkChurchExists(website: string, progress?: "join"): Promise<ChurchCheck> {
  const searchParams = new URLSearchParams();
  searchParams.set("website", website);

  const response = await fetch(`/api/churches/check?${searchParams.toString()}`, {
    cache: "no-store",
    headers: progress ? { "X-Church-Progress": progress } : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Failed to check church existence");
  return checkResult.parse(await response.json());
}

export class ChurchConflict extends Error {
  constructor(readonly check: z.infer<typeof conflict>) {
    super(check.exists ? "Church already exists" : "An evaluation is already in progress.");
  }
}

const operation = z.object({ operationId: z.uuidv4(), startedAt: z.iso.datetime() });
export const pendingProgress = operation.extend({
  status: z.literal("pending"),
  stage: z.enum(["reading", "reviewing", "saving"]).nullable(),
});
const accepted = pendingProgress.extend({ receipt: z.uuidv4() });
const progress = z.discriminatedUnion("status", [
  pendingProgress,
  operation.extend({ status: z.literal("saved"), churchId: z.string().trim().min(1) }),
  operation.extend({ status: z.literal("failed") }),
]);

export async function fetchChurchProgress(domain: string, operationId: string, receipt: string) {
  const query = new URLSearchParams({ operationId, website: domain });
  const response = await fetch(`/api/web/churches/status?${query}`, {
    cache: "no-store",
    headers: { "X-Church-Receipt": receipt },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Unable to check evaluation progress.");
  const result = progress.parse(await response.json());
  if (result.operationId !== operationId) throw new Error("Could not confirm the evaluation.");
  return result;
}

type ChurchCreation = { website: string; forceReEvaluate?: boolean };

export function createChurch(payload: ChurchCreation): Promise<ChurchDetail>;
export function createChurch(payload: { website: string }, prefer: "respond-async"): Promise<ChurchDetail | z.infer<typeof accepted>>;
export async function createChurch(payload: ChurchCreation, prefer?: "respond-async") {
  const response = await fetch(`/api/web/churches`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(prefer && { Prefer: prefer }) },
    // Only bound the acknowledgment. Synchronous admin requests wait for the evaluation itself.
    signal: prefer ? AbortSignal.timeout(15_000) : undefined,
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    if (response.status === 409) {
      const result = conflict.safeParse(error);
      if (result.success) throw new ChurchConflict(result.data);
    }
    throw new Error(error?.error ?? "Unable to create church");
  }

  const church = await response.json();
  if (prefer && response.status === 202) return accepted.parse(church);
  if (typeof church?.id !== "string" || !church.id.trim() || typeof church.website !== "string" ||
      normalizeChurchWebsite(church.website)?.domain !== normalizeChurchWebsite(payload.website)?.domain) {
    throw new Error("Could not confirm the saved church.");
  }
  return church as ChurchDetail;
}

export async function deleteChurch(id: string): Promise<{ ok: true; id: string }> {
  const response = await fetch(`/api/churches/${id}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(error?.error ?? "Unable to delete church");
  }

  return (await response.json()) as { ok: true; id: string };
}
