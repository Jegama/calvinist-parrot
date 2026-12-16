import { z } from "zod";
import { normalizeChurchWebsite, type ChurchCheck } from "@/lib/church-evaluation/website";
import type { ChurchDetail, ChurchListResponse, ChurchMetaResponse, ChurchSearchResult } from "@/types/church";

export type ChurchFilters = {
  page?: number;
  pageSize?: number;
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
  if (params.state) searchParams.set("state", params.state);
  if (params.city) searchParams.set("city", params.city);
  if (params.denomination) searchParams.set("denomination", params.denomination);
  if (params.confessional) searchParams.set("confessional", params.confessional);
  if (params.status) searchParams.set("status", params.status);
  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

async function fetchChurchPage(filters: ChurchFilters, page: number): Promise<ChurchListResponse> {
  const response = await fetch(`/api/churches${buildQuery({ ...filters, page })}`, { cache: "no-store" });

  if (!response.ok) {
    throw new Error("Failed to load churches");
  }

  return (await response.json()) as ChurchListResponse;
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
const pending = z.object({ exists: z.literal(false), pending: z.literal(true), operationId: z.string().trim().min(1) });
const conflict = z.union([listing, pending]);
const checkResult = z.union([conflict, z.object({ exists: z.literal(false), pending: z.literal(false).optional() })]);

export async function checkChurchExists(website: string): Promise<ChurchCheck> {
  const searchParams = new URLSearchParams();
  searchParams.set("website", website);

  const response = await fetch(`/api/churches/check?${searchParams.toString()}`, {
    cache: "no-store",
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

export async function createChurch(payload: {
  website: string;
  forceReEvaluate?: boolean;
}): Promise<ChurchDetail> {
  const response = await fetch(`/api/web/churches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
