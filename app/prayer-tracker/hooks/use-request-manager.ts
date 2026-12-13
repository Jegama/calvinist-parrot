import { useCallback, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import * as api from "../api";
import { dateInputToIso, isoToDateInput, resetPersonalForm, validatePersonalForm } from "../utils";
import type { AppwriteUser, NewPersonalFormState, PersonalSheetState, UnifiedRequest } from "../types";

const EMPTY_REQUEST_SHEET: PersonalSheetState = {
  id: "",
  requestText: "",
  notes: "",
  status: "ACTIVE",
  linkedToFamily: "household",
  lastPrayedAt: "",
};

type UseRequestManagerOptions = {
  user: AppwriteUser | null;
  refreshLists: () => Promise<boolean>;
  queryClient: QueryClient;
};

export function useRequestManager({ user, refreshLists, queryClient }: UseRequestManagerOptions) {
  const [newRequest, setNewRequest] = useState<NewPersonalFormState>({
    text: "",
    notes: "",
    linkedToFamily: "household",
  });
  const [requestFormError, setRequestFormError] = useState<string | null>(null);

  const [isRequestSheetOpen, setIsRequestSheetOpen] = useState(false);
  const [requestSheet, setRequestSheet] = useState<PersonalSheetState>(EMPTY_REQUEST_SHEET);
  const [requestSheetLoading, setRequestSheetLoading] = useState(false);
  const [requestSheetError, setRequestSheetError] = useState<string | null>(null);
  const [answeringRequestId, setAnsweringRequestId] = useState<string | null>(null);

  const handleNewRequestChange = useCallback((changes: Partial<NewPersonalFormState>) => {
    setNewRequest((prev) => ({ ...prev, ...changes }));
    setRequestFormError(null);
  }, []);

  const resetRequestSheet = useCallback(() => {
    setRequestSheet(EMPTY_REQUEST_SHEET);
    setRequestSheetLoading(false);
    setRequestSheetError(null);
  }, []);

  const closeRequestSheet = useCallback(() => {
    setIsRequestSheetOpen(false);
    resetRequestSheet();
  }, [resetRequestSheet]);

  const createRequest = useCallback(async () => {
    if (!user) return;

    const validationError = validatePersonalForm(newRequest);
    if (validationError) {
      setRequestFormError(validationError);
      return;
    }

    setRequestFormError(null);

    const payload = {
      requestText: newRequest.text.trim(),
      notes: newRequest.notes.trim() || undefined,
      linkedToFamily: newRequest.linkedToFamily,
    };

    const result = await api.createUnifiedRequest(payload);

    if (!result.success) {
      setRequestFormError(result.error);
      return;
    }

    setNewRequest(resetPersonalForm());
    await refreshLists();
  }, [newRequest, refreshLists, user]);

  const original = useRef<UnifiedRequest | null>(null);
  const openRequestSheet = useCallback((item: UnifiedRequest) => {
    original.current = item;
    const linkedTo = item.familyId || "household";
    const lastPrayedDate = isoToDateInput(item.lastPrayedAt);
    setRequestSheet({
      id: item.id,
      requestText: item.requestText,
      notes: item.notes ?? "",
      status: item.status ?? "ACTIVE",
      linkedToFamily: linkedTo,
      originalLinkedToFamily: linkedTo,
      lastPrayedAt: lastPrayedDate,
    });
    setRequestSheetError(null);
    setIsRequestSheetOpen(true);
  }, []);

  const handleRequestSheetChange = useCallback((changes: Partial<PersonalSheetState>) => {
    setRequestSheet((prev) => ({ ...prev, ...changes }));
    setRequestSheetError(null);
  }, []);

  const saveRequestSheet = useCallback(async () => {
    if (!user || !requestSheet.id) return;

    const trimmed = requestSheet.requestText.trim();
    if (!trimmed) {
      setRequestSheetError("Request text is required.");
      return;
    }

    const lastPrayedAtIso = dateInputToIso(requestSheet.lastPrayedAt);
    if (requestSheet.lastPrayedAt.trim() && !lastPrayedAtIso) {
      setRequestSheetError("Please choose a valid last prayed date.");
      return;
    }

    setRequestSheetLoading(true);
    setRequestSheetError(null);

    const isHouseholdRequest = (requestSheet.originalLinkedToFamily || requestSheet.linkedToFamily) === "household";

    const before = original.current!;
    const changes: Partial<UnifiedRequest> = {};
    if (trimmed !== before.requestText) changes.requestText = trimmed;
    if (requestSheet.notes !== (before.notes ?? "")) changes.notes = requestSheet.notes.trim() || null;
    if (requestSheet.lastPrayedAt !== isoToDateInput(before.lastPrayedAt)) changes.lastPrayedAt = lastPrayedAtIso;
    if (!Object.keys(changes).length && requestSheet.originalLinkedToFamily === requestSheet.linkedToFamily) {
      return closeRequestSheet();
    }
    const result = await api.updateUnifiedRequest(requestSheet.id, {
      ...changes,
      isHouseholdRequest,
      linkedToFamily: requestSheet.linkedToFamily,
      originalLinkedToFamily: requestSheet.originalLinkedToFamily,
    });

    if (!result.success) {
      setRequestSheetError(result.error);
      setRequestSheetLoading(false);
      return;
    }

    closeRequestSheet();
    await refreshLists();
    setRequestSheetLoading(false);
  }, [closeRequestSheet, refreshLists, requestSheet, user]);

  const deleteRequest = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      if (!user) return;
      setRequestSheetError(null);

      const result = await api.deleteUnifiedRequest(requestId, isHouseholdRequest);

      if (!result.success) {
        setRequestSheetError(result.error);
        return;
      }

      if (requestSheet.id === requestId) {
        closeRequestSheet();
      }

      await refreshLists();
    },
    [closeRequestSheet, refreshLists, requestSheet.id, user]
  );

  const reopenRequest = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      if (!user) return;
      setRequestSheetLoading(true);
      setRequestSheetError(null);

      const result = await api.updateUnifiedRequest(requestId, {
        status: "ACTIVE",
        isHouseholdRequest,
      });

      if (!result.success) {
        setRequestSheetError(result.error);
        setRequestSheetLoading(false);
        return;
      }

      if (requestSheet.id === requestId) {
        setRequestSheet((prev) => ({
          ...prev,
          status: "ACTIVE",
        }));
      }

      await refreshLists();
      setRequestSheetLoading(false);
    },
    [refreshLists, requestSheet.id, user]
  );

  const markRequestAnswered = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      if (!user) return;
      setAnsweringRequestId(requestId);
      setRequestSheetError(null);

      const result = await api.updateUnifiedRequest(requestId, {
        markAnswered: true,
        isHouseholdRequest,
      });

      if (!result.success) {
        setRequestSheetError(result.error);
        setAnsweringRequestId(null);
        return;
      }

      if (requestSheet.id === requestId) {
        setRequestSheet((prev) => ({
          ...prev,
          status: "ANSWERED",
        }));
      }

      await refreshLists();
      setAnsweringRequestId(null);

      queryClient.setQueryData(["profile-overview", user.$id], (oldData: unknown) => {
        if (!oldData || typeof oldData !== "object" || !("profile" in oldData)) return oldData;
        const data = oldData as { profile?: { answeredPersonalCount?: number; answeredFamilyCount?: number } };
        if (!data.profile) return oldData;
        const profile = data.profile;
        return {
          ...data,
          profile: {
            ...profile,
            answeredPersonalCount: isHouseholdRequest
              ? (profile.answeredPersonalCount || 0) + 1
              : profile.answeredPersonalCount,
            answeredFamilyCount: !isHouseholdRequest
              ? (profile.answeredFamilyCount || 0) + 1
              : profile.answeredFamilyCount,
          },
        };
      });
    },
    [queryClient, refreshLists, requestSheet.id, user]
  );

  return {
    newRequest,
    requestFormError,
    handleNewRequestChange,
    createRequest,
    isRequestSheetOpen,
    requestSheet,
    requestSheetLoading,
    requestSheetError,
    openRequestSheet,
    closeRequestSheet,
    handleRequestSheetChange,
    saveRequestSheet,
    deleteRequest,
    reopenRequest,
    markRequestAnswered,
    answeringRequestId,
  } as const;
}
