import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";

import { denominationSchema, resourceIdSchema } from "@/lib/api/contracts/common";
import { getAuthenticatedUser } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { normalizeProfileName, normalizeUsername, PROFILE_NAME_MAX_LENGTH, USERNAME_HINT } from "@/lib/profile-identity";
import {
  editUserProfile,
  toPublicProfile,
  getUserProfileForAppwriteUser,
  isUniqueConstraintError,
  upsertUserProfileFromAppwriteUser,
} from "@/lib/user-profile";

const nameField = z.string().transform(normalizeProfileName).pipe(
  z.string({ error: `Names must be 1–${PROFILE_NAME_MAX_LENGTH} characters.` }),
);

const profileEdits = z.object({
  username: z.string().transform(normalizeUsername).pipe(z.string({ error: USERNAME_HINT })).optional(),
  firstName: nameField.optional(),
  lastName: nameField.optional(),
  denomination: denominationSchema.optional(),
}).refine((edits) => Object.keys(edits).length > 0, "Choose a profile field to update.");

const churchEdit = z.strictObject({
  expectedProfileId: resourceIdSchema,
  churchId: resourceIdSchema.nullable(),
});

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  return NextResponse.json(toPublicProfile(await getUserProfileForAppwriteUser(user, getAuthenticatedUser)));
}

export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  return NextResponse.json(toPublicProfile(await upsertUserProfileFromAppwriteUser(user)));
}

export async function PATCH(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (body && typeof body === "object" && "churchId" in body) {
    const edit = churchEdit.safeParse(body);
    if (!edit.success) return NextResponse.json({ error: "Invalid church selection." }, { status: 400 });
    try {
      // A login in another tab can change the session after the form loads.
      const { count } = await prisma.userProfile.updateMany({
        where: { appwriteUserId: user.$id, id: edit.data.expectedProfileId },
        data: { churchId: edit.data.churchId },
      });
      if (!count) return NextResponse.json({ error: "Your account changed. Reload Profile." }, { status: 409 });
      return NextResponse.json({ success: true });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        return NextResponse.json({ error: "This church is no longer listed. Search again." }, { status: 404 });
      }
      throw error;
    }
  }

  const parsed = profileEdits.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  try {
    await editUserProfile(user, parsed.data);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (parsed.data.username && isUniqueConstraintError(error)) {
      return NextResponse.json({ error: "That username is already in use." }, { status: 409 });
    }
    console.error("Error updating user profile:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
