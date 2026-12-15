// app/api/kids-discipleship/annual-plan/route.ts
// GET: Returns all annual plans for all children in household, grouped by child
// POST: Create new annual plan for child/year
// PATCH: Update current year's plan (reject if year already passed)

import { NextResponse } from "next/server";
import { z } from "zod";
import { checkJournalScope, savePlanVersion } from "@/lib/journal-write";
import { annualPlanFields } from "@/lib/plan-fields";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { assertHouseholdAccess } from "@/lib/householdService";

/**
 * GET /api/kids-discipleship/annual-plan
 * Query params: memberId (optional - filter to one child)
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const memberId = searchParams.get("memberId");

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;

  // Get user's household
  const member = await prisma.prayerMember.findFirst({
    where: { appwriteUserId: userId },
    select: { spaceId: true },
  });

  if (!member) {
    return NextResponse.json(
      { error: "No household found for user" },
      { status: 404 }
    );
  }

  // Get all children in the household
  const children = await prisma.prayerMember.findMany({
    where: {
      spaceId: member.spaceId,
      isChild: true,
      ...(memberId ? { id: memberId } : {}),
    },
    select: {
      id: true,
      displayName: true,
      birthdate: true,
      annualPlans: {
        orderBy: { year: "desc" },
      },
    },
  });

  type AnnualPlanChild = (typeof children)[number];
  type ChildAnnualPlan = AnnualPlanChild["annualPlans"][number];

  // Group plans by child
  const result = children.map((child: AnnualPlanChild) => ({
    memberId: child.id,
    childName: child.displayName,
    birthdate: child.birthdate?.toISOString() ?? null,
    plans: child.annualPlans.map((plan: ChildAnnualPlan) => ({
      id: plan.id,
      year: plan.year,
      characterGoal: plan.characterGoal,
      characterScripture: plan.characterScripture,
      characterAction: plan.characterAction,
      competencyGoal: plan.competencyGoal,
      competencyScripture: plan.competencyScripture,
      competencyAction: plan.competencyAction,
      competencyType: plan.competencyType,
      blessingsPlan: plan.blessingsPlan,
      consequencesPlan: plan.consequencesPlan,
      themeVerse: plan.themeVerse,
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
    })),
  }));

  return NextResponse.json({ children: result });
}

/**
 * POST /api/kids-discipleship/annual-plan
 * Body: { memberId, year, characterGoal, competencyGoal, ... }
 */
export async function POST(request: Request) {
  const body = await request.json();
  const {
    memberId,
    year,
    characterGoal,
    characterScripture,
    characterAction,
    competencyGoal,
    competencyScripture,
    competencyAction,
    competencyType,
    blessingsPlan,
    consequencesPlan,
    themeVerse,
  } = body;

  if (!memberId || !year || !characterGoal || !competencyGoal) {
    return NextResponse.json(
      {
        error:
          "Missing required fields: memberId, year, characterGoal, competencyGoal",
      },
      { status: 400 }
    );
  }

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;
  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  const draftId = z.uuid().optional().safeParse(body.draftId);
  if (!draftId.success) return NextResponse.json({ error: "Invalid draft identifier." }, { status: 400 });

  // Verify the child belongs to user's household
  const child = await prisma.prayerMember.findUnique({
    where: { id: memberId },
    select: { spaceId: true, isChild: true },
  });

  if (!child || !child.isChild) {
    return NextResponse.json(
      { error: "Child member not found" },
      { status: 404 }
    );
  }

  // Verify user has access to this household
  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  if (year < new Date().getFullYear()) {
    return NextResponse.json({ error: "Cannot create past year plans" }, { status: 400 });
  }

  const fields = {
    characterGoal, characterScripture, characterAction,
    competencyGoal, competencyScripture, competencyAction, competencyType: competencyType || "PERSONAL",
    blessingsPlan, consequencesPlan, themeVerse,
  };
  const target = { id: draftId.data, memberId, year };
  const plan = await savePlanVersion({
    period: year,
    fields,
    write: prisma.discipleshipAnnualPlan.create({ data: { ...target, ...fields } }),
    read: draftId.data ? () => prisma.discipleshipAnnualPlan.findUnique({ where: target }) : undefined,
  });
  if (plan instanceof Response) return plan;

  return NextResponse.json({ plan }, { status: 201 });
}

/**
 * PATCH /api/kids-discipleship/annual-plan
 * Body: { planId, memberId?, year?, expectedUpdatedAt?, ...fields to update }
 * Only allows updating current or future year plans
 */
export async function PATCH(request: Request) {
  const body = await request.json();
  const { planId, ...updates } = body;

  if (!planId) {
    return NextResponse.json(
      { error: "Missing planId" },
      { status: 400 }
    );
  }

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;
  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  // Get the plan and verify access
  const plan = await prisma.discipleshipAnnualPlan.findUnique({
    where: { id: planId },
    include: {
      member: {
        select: { spaceId: true, isChild: true },
      },
    },
  });

  if (!plan?.member.isChild) {
    return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  }

  // Verify user has access to this household
  try {
    await assertHouseholdAccess(userId, plan.member.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // The editor sends the selected child and year as preconditions, never as edits.
  if ((body.memberId !== undefined && body.memberId !== plan.memberId) ||
      (body.year !== undefined && body.year !== plan.year)) {
    return NextResponse.json({ error: "The selected child or year does not match this plan." }, { status: 409 });
  }

  // Check if the plan is for a past year (immutable)
  const currentYear = new Date().getFullYear();
  if (plan.year < currentYear) {
    return NextResponse.json(
      { error: "Cannot edit past year plans" },
      { status: 400 }
    );
  }

  const stale = body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== plan.updatedAt.toISOString();
  const filteredUpdates: Record<string, unknown> = {};
  for (const key of annualPlanFields) {
    if (key in updates) {
      filteredUpdates[key] = updates[key];
    }
  }

  const target = { id: plan.id, memberId: plan.memberId, year: plan.year };
  const updatedPlan = await savePlanVersion({
    period: plan.year,
    fields: filteredUpdates,
    patch: true,
    write: stale ? null : prisma.discipleshipAnnualPlan.update({
      where: { ...target, updatedAt: plan.updatedAt },
      data: filteredUpdates,
    }),
    read: request.headers.get("x-parrot-draft-retry") === "1"
      ? () => prisma.discipleshipAnnualPlan.findUnique({ where: target }) : undefined,
  });
  if (updatedPlan instanceof Response) return updatedPlan;

  return NextResponse.json({ plan: updatedPlan });
}
