import { Button } from "@/components/ui/button";

export function ChatSessionCheck({ retry }: { retry?: () => void }) {
  return (
    <main className="flex flex-col items-center gap-3 px-4 py-12 text-center">
      <p role="status">{retry ? "We couldn’t verify your session. Keep this tab open to recover your draft." : "Checking your session…"}</p>
      {retry && <Button onClick={retry}>Check again</Button>}
    </main>
  );
}
