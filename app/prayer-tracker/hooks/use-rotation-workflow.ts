import { useRef, useState } from "react";
import * as api from "../api";
import type { Family, Member, PrayerSession, Rotation, UnifiedRequest } from "../types";

type Options = {
  session: PrayerSession | null;
  members: Member[];
  families: Family[];
  requests: UnifiedRequest[];
  refresh: () => Promise<boolean>;
};

export function useRotationWorkflow({ session, members, families, requests, refresh }: Options) {
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ sessionId?: string; message: string } | null>(null);

  // Keep the same reading order on every device, even while changing leaders.
  const active = session?.rotation;
  const familyAssignments: Record<string, string> = {};
  const personalSelections: Record<string, boolean> = {};
  const rotation: Rotation | null = active ? {
    flowId: active.id,
    families: active.plan.families.flatMap(({ id, memberId, requestIds }) => {
      const family = families.find(f => f.id === id && !f.archivedAt);
      if (!family) return [];
      familyAssignments[id] = members.some(m => m.id === memberId) ? memberId : "skip";
      return [{
        ...family,
        requests: requestIds.flatMap(requestId => {
          const prayer = requests.find(r => r.id === requestId && r.familyId === id && r.status === "ACTIVE");
          return prayer ? [{ ...prayer, familyId: id }] : [];
        }),
      }];
    }),
    personal: active.plan.personal.flatMap(({ id, selected }) => {
      const prayer = requests.find(r => r.id === id && !r.familyId && r.status === "ACTIVE");
      if (!prayer) return [];
      personalSelections[id] = selected;
      return [prayer];
    }),
  } : null;

  async function save(action: api.SessionAction, shown?: Promise<void>) {
    if (!session || saving.current) return;
    saving.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await shown?.catch(() => {});
      const result = await api.updateSession(session, action);
      const refreshed = await refresh();
      if (!result.success || !refreshed) {
        setNotice({
          sessionId: active?.id,
          message: result.success ? "Saved. Reconnecting to your household…" : result.error,
        });
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return {
    rotation, familyAssignments, personalSelections, busy,
    // A successful sync may have recovered a lost response and replaced the plan with its receipt.
    error: notice && notice.sessionId === active?.id ? notice.message : null,
    hasSelections: Object.values(familyAssignments).some(id => id !== "skip") || Object.values(personalSelections).some(Boolean),
    computeRotation: () => save({ kind: "start" }),
    handleFamilyAssignmentChange: (familyId: string, memberId: string) => save({ kind: "family", familyId, memberId }),
    handlePersonalSelectionChange: (requestId: string, selected: boolean) => save({ kind: "personal", requestId, selected }),
    handleCancelRotation: () => save({ kind: "cancel" }),
    confirmRotation: (shown?: Promise<void>) => save({ kind: "confirm" }, shown),
  };
}
