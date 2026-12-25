import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/auth";
import { recordFirstDisplay } from "@/lib/analytics/journal-adoption";
import { inJournalDisplayPilot } from "@/lib/analytics/journal-display-window";
import { rejectInvalidObservation } from "@/lib/analytics/observation-request";
import prisma from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";

const observation = z.object({ visit: z.enum(["original", "return"]) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const rejected = rejectInvalidObservation(request);
  if (rejected) return rejected;
  const { user, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !user) return errorResponse ?? new Response(null, { status: 401 });
  if (!checkRateLimit(`journal-display:${user.$id}`, 60, 60_000)) return new Response(null, { status: 429 });

  const receipt = observation.safeParse(await request.json().catch(() => null));
  if (!receipt.success) return new Response(null, { status: 400 });
  const now = new Date();
  if (inJournalDisplayPilot(user.registration, now)) {
    const { id } = await params;
    // An INSERT … SELECT verifies the owner and first successful entry in one
    // statement. Do not reveal whether a supplied entry exists or qualified.
    await recordFirstDisplay(prisma, { id: user.$id, registeredAt: new Date(user.registration) }, id, receipt.data.visit, now)
      .catch(() => console.warn("Journal display observation unavailable"));
  }
  return new Response(null, { status: 204 });
}
