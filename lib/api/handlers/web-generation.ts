import prisma from "@/lib/prisma";

// Stop may run here or on a different server. Cancel local work immediately
// after Stop commits and check the authoritative lease during silent tools.
const local = new Map<string, () => void>();

export function revokeWebGeneration(holder: string) {
  local.get(holder)?.();
}

export function watchWebGeneration(
  chatId: string,
  holder: string,
  signal: AbortSignal,
  revocation: AbortController,
  closeStream: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  const dispose = () => {
    clearTimeout(timer);
    local.delete(holder);
    signal.removeEventListener("abort", onAbort);
  };
  const onAbort = () => {
    dispose();
    // A tool or the initial workflow lookup may still be awaiting a remote response.
    closeStream();
  };
  const cancel = () => {
    if (local.get(holder) === cancel) revocation.abort();
  };
  const readLease = async (): Promise<void> => {
    signal.throwIfAborted();
    const lease = await prisma.mcpChatLease.findFirst({
      where: { chatId, holder, expiresAt: { gt: new Date() } },
      select: { chatId: true },
    });
    // Normal completion may have already released its own lease.
    if (local.get(holder) !== cancel) return;
    if (!lease) return cancel();
    // Schedule after each read so a slow database cannot queue overlapping checks.
    timer = setTimeout(() => { void check().catch(cancel); }, 1000);
  };
  function check(): Promise<void> {
    clearTimeout(timer);
    return pending ??= readLease().finally(() => { pending = undefined; });
  }
  local.set(holder, cancel);
  if (signal.aborted) onAbort();
  else {
    signal.addEventListener("abort", onAbort, { once: true });
    void check().catch(cancel);
  }
  return { check, dispose };
}
