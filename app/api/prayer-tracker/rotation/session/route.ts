import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { getMembershipForUser } from "@/lib/householdService";
import { suggestRotation } from "../suggestions";
import { changeSession, sessionKey } from "../session-store";
import type { PrayerPlan } from "@/app/prayer-tracker/types";

export async function GET() {
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (!userId || errorResponse) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const space = await prisma.$transaction(async tx => {
    const membership = await tx.prayerMember.findFirst({
      where: { appwriteUserId: userId },
      select: { space: { select: {
        id: true, version: true,
        rotation: { select: { id: true, startedById: true, plan: true, createdAt: true } },
        prayerLogs: { orderBy: { confirmedAt: "desc" }, take: 1 },
      } } },
    });
    return membership?.space;
  }, { isolationLevel: "RepeatableRead" });

  return NextResponse.json(space ? {
    spaceId: space.id, version: space.version.toString(),
    rotation: space.rotation, receipt: space.prayerLogs[0] ?? null,
  } : null, { headers: { "Cache-Control": "no-store" } });
}

const start = sessionKey.omit({ rotationId: true });
const update = z.discriminatedUnion("kind", [
  sessionKey.extend({ kind: z.literal("family"), familyId: z.string(), memberId: z.string() }),
  sessionKey.extend({ kind: z.literal("personal"), requestId: z.string(), selected: z.boolean() }),
]);

export async function POST(request: Request) {
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (!userId || errorResponse) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const member = await getMembershipForUser(userId);
  if (!member) return NextResponse.json({ error: "No household found." }, { status: 404 });
  const input = start.safeParse(await request.json().catch(() => null));
  if (!input.success || input.data.spaceId !== member.spaceId) {
    return NextResponse.json({ error: "Refresh your household before starting." }, { status: 409 });
  }
  return changeSession(member, input.data, async tx => {
    const { families, personal, assignments } = await suggestRotation(tx, member.spaceId);
    if (!families.length && !personal.length) {
      return NextResponse.json({ error: "Add a family or an active request before starting a session." }, { status: 400 });
    }
    const plan: PrayerPlan = {
      families: families.map(family => ({
        id: family.id, memberId: assignments[family.id], requestIds: family.requests.map(r => r.id),
      })),
      personal: personal.map(r => ({ id: r.id, selected: true })),
    };
    const created = await tx.prayerRotation.createMany({
      data: [{ spaceId: member.spaceId, startedById: member.memberId, plan }], skipDuplicates: true,
    });
    return created.count > 0;
  });
}

export async function PATCH(request: Request) {
  const input = update.safeParse(await request.json().catch(() => null));
  return edit(input.success ? input.data : null);
}

export async function DELETE(request: Request) {
  const input = sessionKey.safeParse(await request.json().catch(() => null));
  return edit(input.success ? { ...input.data, kind: "cancel" } : null);
}

async function edit(
  input: z.infer<typeof update> | (z.infer<typeof sessionKey> & { kind: "cancel" }) | null,
) {
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (!userId || errorResponse) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const member = await getMembershipForUser(userId);
  if (!input || !member || member.spaceId !== input.spaceId) {
    return NextResponse.json({ error: "Refresh your household before editing." }, { status: 409 });
  }
  return changeSession(member, input, async (tx, plan) => {
    if (!plan) return false;
    const where = { id: input.rotationId, spaceId: member.spaceId };
    if (input.kind === "cancel") {
      await tx.prayerRotation.delete({ where });
      return true;
    }
    if (input.kind === "family") {
      const family = plan.families.find(f => f.id === input.familyId);
      if (!family) return false;
      if (input.memberId !== "skip" && !await tx.prayerMember.findFirst({
        where: { id: input.memberId, spaceId: member.spaceId },
      })) return false;
      family.memberId = input.memberId;
    } else {
      const prayer = plan.personal.find(r => r.id === input.requestId);
      if (!prayer) return false;
      prayer.selected = input.selected;
    }
    await tx.prayerRotation.update({ where, data: { plan } });
    return true;
  });
}
