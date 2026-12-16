import { Prisma } from "@prisma/client";
import { z } from "zod";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { ARCHIVED_CATEGORY } from "@/app/prayer-tracker/constants";
import { defaultCategories, isFamilyArchived } from "@/app/prayer-tracker/utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import { bumpSpaceVersion, getHouseholdFirstNames, withPrayerAttribution } from "@/lib/householdService";

type RouteContext = { params: Promise<{ familyId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { familyId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    familyName?: string;
    parents?: string;
    children?: string[];
    categoryTag?: string | null;
    lastPrayedAt?: string | null;
    expected?: unknown;
    archive?: boolean;
    unarchive?: boolean;
    restoreCategory?: string | null;
  };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { familyName, parents, children, categoryTag, lastPrayedAt, archive, unarchive } = body;
  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  const family = await prisma.prayerFamily.findFirst({
    where: { id: familyId, spaceId: membership.spaceId },
  });

  if (!family) return NextResponse.json({ error: "Family not found" }, { status: 404 });

  const data: Record<string, unknown> = {};
  if (typeof familyName === "string" && familyName.trim().length) data.familyName = familyName.trim();
  if (typeof parents === "string") data.parents = parents.trim();
  if (Array.isArray(children)) data.children = children;
  if (lastPrayedAt !== undefined) {
    if (lastPrayedAt === null || lastPrayedAt === "") {
      data.lastPrayedAt = null;
    } else {
      const parsed = new Date(lastPrayedAt);
      if (!Number.isNaN(parsed.getTime())) {
        data.lastPrayedAt = parsed;
      }
    }
  }
  if (archive && unarchive) {
    return NextResponse.json({ error: "Choose either archive or restore." }, { status: 400 });
  }
  const guard: Pick<Prisma.prayerFamilyWhereInput, "archivedAt" | "space"> = {};
  if (archive) {
    // Older tabs submit categoryTag: "Archived". Keep the existing category instead.
    data.archivedAt = new Date();
  } else if (unarchive) {
    // An old tab always sent categoryTag: null, even without an explicit choice.
    const target = z.string().trim().min(1).nullable().safeParse(body.restoreCategory);
    if (!target.success || target.data === ARCHIVED_CATEGORY || !isFamilyArchived(family)) {
      return NextResponse.json({ error: "Reload the page and choose a category before restoring this family." }, { status: 409 });
    }
    if (target.data && !defaultCategories.includes(target.data)) {
      // Custom categories exist only while an active family in this household uses them.
      guard.space = { families: { some: { archivedAt: null, categoryTag: target.data } } };
    }
    data.archivedAt = null;
    data.categoryTag = target.data;
  } else if (categoryTag !== undefined) {
    if (isFamilyArchived(family) || categoryTag?.trim() === ARCHIVED_CATEGORY) {
      return NextResponse.json({ error: "Use Archive or Restore family to change archive status." }, { status: 409 });
    }
    // A partner could archive the family without changing its tag during this edit.
    guard.archivedAt = null;
    data.categoryTag = categoryTag?.trim() || null;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "No updates provided" }, { status: 400 });
  }

  const expected = z.object({
    familyName: z.string().optional(), parents: z.string().optional(), children: z.array(z.string()).optional(),
    archivedAt: z.string().datetime().nullish(), categoryTag: z.string().nullish(), lastPrayedAt: z.string().datetime().nullish(),
  }).strict().safeParse(body.expected ?? {});
  if (!expected.success || Object.keys(data).some(field => !(field in expected.data))
    || (archive && (!("categoryTag" in expected.data) || isFamilyArchived(expected.data)))
    || (unarchive && !isFamilyArchived(expected.data))
    || (guard.archivedAt === null && expected.data.archivedAt)) {
    return NextResponse.json({ error: "Reopen the family card before saving your changes." }, { status: 409 });
  }
  const { children: previousChildren, ...previous } = expected.data;
  try {
    const [updated] = await prisma.$transaction([
      prisma.prayerFamily.update({
        where: {
          id: familyId, spaceId: membership.spaceId, ...previous, ...guard,
          children: previousChildren ? { equals: previousChildren } : undefined,
        },
        data,
        include: { lastPrayedBy: { select: { id: true, displayName: true } } },
      }),
      bumpSpaceVersion(prisma, membership.spaceId),
    ]);
    return NextResponse.json(withPrayerAttribution(updated, await getHouseholdFirstNames(membership.spaceId)));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      if (unarchive) {
        return NextResponse.json({ error: "The family or category changed. Reopen the card and check the category." }, { status: 409 });
      }
      return NextResponse.json({
        error: "Someone else changed the same field. Your draft is still here. Copy your edits and reopen the card to see their changes.",
      }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const { familyId } = await context.params;
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !userId) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: userId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  // Require the version shown by the confirmation dialog. If a partner added
  // a request in the meantime, roll back both the card and request deletes.
  const reviewed = z.object({ version: z.string().regex(/^\d{1,19}$/) }).safeParse(await request.json().catch(() => null));
  const conflict = () => NextResponse.json({
    error: "Your household changed. Nothing was deleted. Review the family and its requests again.",
  }, { status: 409 });
  if (!reviewed.success || BigInt(reviewed.data.version) > BigInt("9223372036854775807")) return conflict();
  try {
    await prisma.$transaction([
      prisma.prayerFamilyRequest.deleteMany({ where: { familyId, family: { spaceId: membership.spaceId } } }),
      prisma.prayerFamily.delete({ where: { id: familyId, spaceId: membership.spaceId } }),
      prisma.prayerFamilySpace.update({
        where: { id: membership.spaceId, version: BigInt(reviewed.data.version) },
        data: { version: { increment: 1 } },
        select: { id: true },
      }),
    ]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2025", "P2003", "P2034"].includes(error.code)) {
      return conflict();
    }
    throw error;
  }
}
