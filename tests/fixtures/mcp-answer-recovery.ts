// A controlled MCP host. The normal call stays live while this client checks
// the original turn. Native ChatGPT voice controls its own timers and readout.
type Answer = Record<string, unknown>;

export async function receiveParrotAnswer(
  normal: Promise<Answer>,
  lookup: (signal: AbortSignal) => Promise<Answer>,
  session: AbortSignal,
): Promise<Answer> {
  const finished = Promise.withResolvers<Answer>();
  const reads = new AbortController();
  const sessionEnded = () => finished.resolve({ status: "session_ended" });
  let nextCheck: ReturnType<typeof setInterval> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let reading = false;

  async function check() {
    if (reading || reads.signal.aborted || session.aborted) return;
    reading = true;
    try {
      const saved = await lookup(reads.signal);
      // An early timeout can precede the submission commit.
      if (saved.status !== "pending" && saved.status !== "unavailable") finished.resolve(saved);
    } catch {
      // Another read may succeed within this same recovery window.
    } finally {
      reading = false;
    }
  }

  function beginRecovery() {
    if (deadline || reads.signal.aborted || session.aborted) return;
    clearTimeout(firstCheck);
    deadline = setTimeout(() => finished.resolve({
      status: "expired", message: "The answer could not be retrieved. Open your saved conversation in Parrot history.",
    }), 120_000);
    nextCheck = setInterval(check, 30_000);
    void check();
  }

  const firstCheck = setTimeout(beginRecovery, 120_000);
  normal.then(finished.resolve, beginRecovery);
  session.addEventListener("abort", sessionEnded, { once: true });
  if (session.aborted) sessionEnded();
  try {
    return await finished.promise;
  } finally {
    reads.abort();
    clearTimeout(firstCheck);
    clearTimeout(deadline);
    clearInterval(nextCheck);
    session.removeEventListener("abort", sessionEnded);
  }
}
