import { useCallback, useRef, useState } from "react";
import * as api from "../api";
import { buildPersonalRequestPayload, dateInputToIso, isoToDateInput, resetPersonalForm, validatePersonalForm } from "../utils";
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
  onFamilyRequestCreated: (saved: UnifiedRequest) => void;
};

async function submitRequest(draft: NewPersonalFormState): Promise<api.Result<UnifiedRequest>> {
  const error = validatePersonalForm(draft);
  if (error) return { success: false, error };
  return api.createUnifiedRequest(buildPersonalRequestPayload(draft));
}

export function useRequestManager({ user, refreshLists, onFamilyRequestCreated }: UseRequestManagerOptions) {
  const [newRequest, setNewRequest] = useState<NewPersonalFormState>({
    text: "",
    notes: "",
    linkedToFamily: "household",
  });
  const [requestFormError, setRequestFormError] = useState<string | null>(null);

  const [isRequestSheetOpen, setIsRequestSheetOpen] = useState(false);
  const [requestSheet, setRequestSheet] = useState<PersonalSheetState>(EMPTY_REQUEST_SHEET);
  const [requestSheetAction, setRequestSheetAction] = useState<"saving" | "deleting" | null>(null);
  const [requestSheetError, setRequestSheetError] = useState<string | null>(null);
  const [answeringRequestId, setAnsweringRequestId] = useState<string | null>(null);
  const original = useRef<UnifiedRequest | null>(null);

  const handleNewRequestChange = useCallback((changes: Partial<NewPersonalFormState>) => {
    setNewRequest((prev) => ({ ...prev, ...changes }));
    setRequestFormError(null);
  }, []);

  const resetRequestSheet = useCallback(() => {
    original.current = null;
    setRequestSheet(EMPTY_REQUEST_SHEET);
    setRequestSheetAction(null);
    setRequestSheetError(null);
  }, []);

  const closeRequestSheet = useCallback(() => {
    setIsRequestSheetOpen(false);
    resetRequestSheet();
  }, [resetRequestSheet]);

  const createRequest = useCallback(async () => {
    if (!user) return;

    setRequestFormError(null);
    const result = await submitRequest(newRequest);

    if (!result.success) {
      setRequestFormError(result.error);
      return;
    }

    setNewRequest(resetPersonalForm());
    await refreshLists();
  }, [newRequest, refreshLists, user]);

  // Leave the independent draft in the Requests tab untouched.
  const openNewRequestSheet = useCallback((familyId: string) => {
    original.current = null;
    setRequestSheet({ ...EMPTY_REQUEST_SHEET, linkedToFamily: familyId });
    setRequestSheetError(null);
    setIsRequestSheetOpen(true);
  }, []);

  const openRequestSheet = useCallback((item: UnifiedRequest) => {
    // Each editor gets its own snapshot, even when the same item is reopened.
    // A late delete or answer may refresh the list, but only update its own editor.
    original.current = { ...item };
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
    if (!user || requestSheetAction || !isRequestSheetOpen) return;
    if (!requestSheet.id) {
      setRequestSheetAction("saving");
      setRequestSheetError(null);
      const result = await submitRequest({
        text: requestSheet.requestText,
        notes: requestSheet.notes,
        linkedToFamily: requestSheet.linkedToFamily,
      });
      if (!result.success) {
        setRequestSheetError(result.error);
        setRequestSheetAction(null);
        return;
      }
      onFamilyRequestCreated(result.data);
      closeRequestSheet();
      await refreshLists();
      return;
    }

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

    setRequestSheetAction("saving");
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
      setRequestSheetAction(null);
      return;
    }

    closeRequestSheet();
    await refreshLists();
  }, [closeRequestSheet, isRequestSheetOpen, onFamilyRequestCreated, refreshLists, requestSheet, requestSheetAction, user]);

  const deleteRequest = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      const editor = original.current;
      if (!user || requestSheetAction || editor?.id !== requestId) return;
      setRequestSheetAction("deleting");
      setRequestSheetError(null);

      const result = await api.deleteUnifiedRequest(requestId, isHouseholdRequest);

      if (!result.success) {
        if (editor === original.current) {
          setRequestSheetAction(null);
          setRequestSheetError(result.error);
        }
        return;
      }

      if (editor === original.current) closeRequestSheet();

      await refreshLists();
    },
    [closeRequestSheet, refreshLists, requestSheetAction, user]
  );

  const reopenRequest = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      if (!user || requestSheetAction) return;
      setRequestSheetAction("saving");
      setRequestSheetError(null);

      const result = await api.updateUnifiedRequest(requestId, {
        status: "ACTIVE",
        isHouseholdRequest,
      });

      if (!result.success) {
        setRequestSheetError(result.error);
        setRequestSheetAction(null);
        return;
      }

      if (requestSheet.id === requestId) {
        setRequestSheet((prev) => ({
          ...prev,
          status: "ACTIVE",
        }));
      }

      await refreshLists();
      setRequestSheetAction(null);
    },
    [refreshLists, requestSheet.id, requestSheetAction, user]
  );

  const markRequestAnswered = useCallback(
    async (requestId: string, isHouseholdRequest: boolean) => {
      if (!user) return;
      const editor = original.current;
      const editing = () => editor?.id === requestId && editor === original.current;
      setAnsweringRequestId(requestId);
      if (editing()) setRequestSheetError(null);

      const result = await api.updateUnifiedRequest(requestId, {
        markAnswered: true,
        isHouseholdRequest,
      });

      if (!result.success) {
        if (editing()) setRequestSheetError(result.error);
        setAnsweringRequestId(id => id === requestId ? null : id);
        return;
      }

      if (editing()) {
        setRequestSheet((prev) => ({
          ...prev,
          status: "ANSWERED",
        }));
      }

      await refreshLists();
      setAnsweringRequestId(id => id === requestId ? null : id);
    },
    [refreshLists, user]
  );

  return {
    newRequest,
    requestFormError,
    handleNewRequestChange,
    createRequest,
    isRequestSheetOpen,
    requestSheet,
    requestSheetAction,
    requestSheetError,
    openNewRequestSheet,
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
