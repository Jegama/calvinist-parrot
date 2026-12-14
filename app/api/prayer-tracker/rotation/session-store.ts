import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import prisma from "@/lib/prisma";
import type { HouseholdMembership } from "@/lib/householdService";
import type { PrayerPlan } from "@/app/prayer-tracker/types";

export const sessionKey = z.object({
  spaceId: z.string().min(1),
  version: z.string().regex(/^\d{1,19}$/),
  rotationId: z.string().uuid(),
});

type Key = Omit<z.infer<typeof sessionKey>, "rotationId"> & { rotationId?: string };

function conflict() {
  return NextResponse.json(
    { error: "Your household changed. Review the latest session before trying again." },
    { status: 409 }
  );
}

class StaleSession extends Error {}

export async function changeSession(
  member: HouseholdMembership,
  key: Key,
  apply: (tx: Prisma.TransactionClient, plan?: PrayerPlan) => Promise<boolean | NextResponse>,
  onConfirmed?: (tx: Prisma.TransactionClient, confirmedAt: Date) => Promise<void>
) {
  const { spaceId, rotationId } = key;
  if (member.spaceId !== spaceId) return conflict();
  try {
    return await prisma.$transaction(async (tx) => {
      // Serialize edits and confirmations on the plan, including a retry waiting for
      // a concurrent confirmation to commit. Never lock the next session on retry.
      const [rotation] = rotationId ? await tx.$queryRaw<{ plan: PrayerPlan }[]>`
        SELECT plan FROM "prayerRotation" WHERE "spaceId" = ${spaceId} AND id = ${rotationId} FOR UPDATE
      ` : [];
      const current = await tx.prayerMember.findFirst({
        where: { id: member.memberId, spaceId },
        select: { space: { select: { version: true } } },
      });
      if (!current) return conflict();
      if (rotationId && !rotation) {
        const receipt = onConfirmed && await tx.prayerLog.findFirst({ where: { rotationId, spaceId } });
        return receipt ? NextResponse.json({ ok: true, receipt }) : conflict();
      }
      if (current.space.version.toString() !== key.version) return conflict();
      const result = await apply(tx, rotation?.plan);
      if (result instanceof NextResponse) return result;
      if (!result) return conflict();

      // A household edit can race the reads above. Roll back the entire mutation
      // if the household changed while assembling or recording the plan.
      const changed = await tx.prayerFamilySpace.updateMany({
        where: { id: spaceId, version: current.space.version },
        data: { version: { increment: 1 } },
      });
      if (!changed.count) throw new StaleSession();
      if (!onConfirmed) return NextResponse.json({ ok: true });
      // Match request edits and journal deletion: prayer rows, household, then
      // profiles. A repeated confirmation returns above without touching any of them.
      const receipt = await tx.prayerLog.findUniqueOrThrow({ where: { rotationId } });
      await onConfirmed(tx, receipt.confirmedAt);
      return NextResponse.json({ ok: true, receipt });
    });
  } catch (error) {
    if (error instanceof StaleSession ||
        (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2003", "P2025"].includes(error.code))) return conflict();
    throw error;
  }
}
