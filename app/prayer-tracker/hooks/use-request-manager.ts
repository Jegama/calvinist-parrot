import { useCallback, useRef, useState } from "react";
import * as api from "../api";
import { buildPersonalRequestPayload, dateInputToIso, isoToDateInput, resetPersonalForm, validatePersonalForm } from "../utils";
import type { AppwriteUser, NewPersonalFormState, PersonalSheetState, UnifiedRequest } from "../types";

const EMPTY_REQUEST_SHEET: PersonalSheetState = {
  id: "",
  requestText: "",
  notes: "",
  linkedToFamily: "household",
  lastPrayedAt: "",
};

export type RequestStatusChange = {
  id: string;
  kind: "answer" | "reopen" | "undo";
  expectedUpdatedAt?: string;
  reopenId?: string;
  pending: boolean;
  error?: string;
};

type UseRequestManagerOptions = {
  user: AppwriteUser | null;
  refreshLists: () => Promise<boolean>;
  showSavedStatus: (before: UnifiedRequest, saved: UnifiedRequest) => void;
  onFamilyRequestCreated: (saved: UnifiedRequest) => void;
};

async function submitRequest(draft: NewPersonalFormState): Promise<api.Result<UnifiedRequest>> {
  const error = validatePersonalForm(draft);
  if (error) return { success: false, error };
  return api.createUnifiedRequest(buildPersonalRequestPayload(draft));
}

export function useRequestManager({ user, refreshLists, showSavedStatus, onFamilyRequestCreated }: UseRequestManagerOptions) {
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
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [statusChange, setStatusChange] = useState<RequestStatusChange | null>(null);
  const changingStatus = useRef(false);
  const original = useRef<UnifiedRequest | null>(null);

  const handleNewRequestChange = useCallback((changes: Partial<NewPersonalFormState>) => {
    setNewRequest((prev) => ({ ...prev, ...changes }));
    setRequestFormError(null);
  }, []);

  const resetRequestSheet = useCallback(() => {
    original.current = null;
    setRequestSheet(EMPTY_REQUEST_SHEET);
    setAnswerError(null);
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
      originalUpdatedAt: item.dateUpdated,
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
    const changes: Partial<Pick<UnifiedRequest, "requestText" | "notes" | "lastPrayedAt">> = {};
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

  async function changeStatus(item: UnifiedRequest, kind: RequestStatusChange["kind"]) {
    if (!user || changingStatus.current || (kind === "undo" && !item.reopenId)) return;
    const editor = original.current;
    // A reviewed retry uses the latest saved row. Keep the opening snapshot
    // for draft comparisons and to isolate late responses from another editor.
    const editing = () => editor?.id === item.id && editor === original.current;
    const retry = statusChange?.id === item.id && statusChange.kind === kind && statusChange.expectedUpdatedAt === item.dateUpdated;
    const reopenId = kind === "reopen" ? (retry ? statusChange.reopenId : crypto.randomUUID())
      : kind === "undo" ? item.reopenId! : undefined;
    const change = { id: item.id, kind, expectedUpdatedAt: item.dateUpdated, reopenId };

    changingStatus.current = true;
    setStatusChange({ ...change, pending: true });
    if (editing()) {
      setAnswerError(null);
      setRequestSheetError(null);
    }
    try {
      const result = await api.updateUnifiedRequest(item.id, {
        isHouseholdRequest: !item.familyId,
        expectedUpdatedAt: item.dateUpdated,
        ...(kind === "answer" ? { markAnswered: true } : kind === "reopen" ? { reopenId } : { undoReopenId: reopenId }),
      });
      if (result.success) {
        showSavedStatus(item, { ...result.data, reopenId });
      }
      // Reconcile interrupted replies even on failure. A stalled list read
      // must not keep Undo or a safe retry disabled after the write settles.
      void refreshLists();
      if (!result.success && editing()) setAnswerError(result.error);
      setStatusChange({ ...change, pending: false, error: result.success ? undefined : result.error });
    } finally {
      changingStatus.current = false;
    }
  }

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
    answerError,
    statusChange,
    changeStatus,
  } as const;
}
