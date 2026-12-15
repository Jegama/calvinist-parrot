import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { useJournalDraft } from "@/hooks/use-journal-draft";
import { verifyJournalResponse } from "@/lib/journal-draft";
import { samePlanFields } from "@/lib/plan-fields";
import type { AnnualPlans } from "./planQueries";

type PlanDraft = Pick<ReturnType<typeof useJournalDraft<object>>, "base" | "fields" | "editing" | "prepare" | "draftId" | "submitted">;

class PlanConflict extends Error {}

export function usePlanSave(
  draft: PlanDraft,
  userId: string,
  memberId: string,
  period: number | string,
  current?: { id: string; updatedAt: string },
) {
  const queryClient = useQueryClient();
  const annual = typeof period === "number";
  const resource = annual ? "annual-plan" : "monthly-vision";
  const label = annual ? "plan" : "vision";
  const queryKey = ["kids-discipleship", resource, memberId];
  const matches = current && draft.fields && (!draft.base || draft.submitted) && current.id === (draft.base?.id ?? draft.draftId)
    && samePlanFields(period, draft.fields, current, !!draft.base);
  const changed = draft.editing && !matches && (
    draft.base?.id !== current?.id || draft.base?.updatedAt !== current?.updatedAt
  );

  const mutation = useMutation({
    mutationKey: [...queryKey, userId, period],
    // Never queue a household publication to run after the editor is gone.
    networkMode: "always",
    mutationFn: async () => {
      if (changed) throw new PlanConflict();
      const { base, fields } = draft;
      const { headers, draftId, confirm } = await draft.prepare();
      const target = base
        ? { ...(annual ? { planId: base.id, memberId, year: period } : { visionId: base.id }), expectedUpdatedAt: base.updatedAt }
        : { memberId, [annual ? "year" : "yearMonth"]: period, draftId };
      const response = await fetch(`/api/kids-discipleship/${resource}`, {
        method: base ? "PATCH" : "POST",
        headers,
        body: JSON.stringify({ ...fields, ...target }),
      }).then(verifyJournalResponse);
      if (response.status === 409) throw new PlanConflict();
      const saved = response.ok && (await response.json())[label];
      if (saved?.id !== (base?.id ?? draftId)) throw new Error("Save not confirmed");
      if (annual) {
        if (saved.year !== period || saved.memberId !== memberId) throw new Error("Unexpected plan target");
        // Both the editor and the review shortcut need the confirmed record
        // before the follow-up read, without replacing a newer household edit.
        await queryClient.cancelQueries({ queryKey });
        queryClient.setQueryData<AnnualPlans>(queryKey, previous => {
          const children = previous?.children ?? [];
          const child = children.find(item => item.memberId === memberId);
          if (!child) return { children: [...children, { memberId, plans: [saved], receiptOnly: true }] };
          const latest = child.plans.find(plan => plan.year === period);
          if (latest && (latest.id !== saved.id || latest.updatedAt > saved.updatedAt)) return previous;
          const plans = [saved, ...child.plans.filter(plan => plan.year !== period)];
          return { children: children.map(item => item === child ? { ...child, plans } : item) };
        });
      }
      confirm();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: ["kids-discipleship", "progression", userId, memberId] });
    },
    onError: (error) => {
      if (error instanceof PlanConflict) queryClient.invalidateQueries({ queryKey });
    },
  });

  const conflict = changed || (!matches && mutation.error instanceof PlanConflict);
  const message = conflict
    ? `The saved ${label} changed. Copy what you want to keep before discarding your draft.`
    : mutation.isError ? `We couldn’t confirm your ${label} was saved. Your draft is still here.` : null;
  return { mutate: mutation.mutate, reset: mutation.reset, isPending: mutation.isPending, conflict, message };
}
