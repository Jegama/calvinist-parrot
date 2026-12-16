import { z } from "zod";

const receipt = z.object({
  id: z.string().uuid(),
  memberId: z.string(),
  answeredAt: z.string().datetime().nullable(),
  changedAt: z.string().datetime(),
});

// A later edit or prayer invalidates Undo, even if the request is active again.
export function currentReopen(request: { reopenReceipt: unknown; dateUpdated: Date }, memberId: string) {
  if (!request.reopenReceipt) return null;
  const result = receipt.safeParse(request.reopenReceipt);
  return result.success && result.data.memberId === memberId && result.data.changedAt === request.dateUpdated.toISOString()
    ? result.data
    : null;
}
