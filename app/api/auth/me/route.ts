import { AppwriteException } from "node-appwrite";
import { NextResponse } from "next/server";

import { getSessionAccount, toSerializableUser } from "@/lib/appwrite/server";
import { hasVerificationEmail } from "@/lib/appwrite/verification";
import { getAuthenticatedUser } from "@/lib/auth";
import { getUserProfileForAppwriteUser, toPublicProfile } from "@/lib/user-profile";

export async function GET() {
  // The general access check denies access on any provider error. Here
  // a negative answer also authorizes removal of private device drafts.
  const account = await getSessionAccount();
  let user;
  if (account) {
    try {
      user = await account.get();
      if (!user?.$id) throw new Error("Missing account identity");
    } catch (error) {
      if (!(error instanceof AppwriteException && error.code === 401)) {
        return NextResponse.json({ error: "Unable to check your session." }, { status: 503 });
      }
    }
  }

  if (!user) {
    // An earlier guest read can finish after a sign-in has issued a new cookie.
    return NextResponse.json({ authenticated: false, user: null, profile: null, verificationEmailSent: false });
  }

  const [profile, verificationEmailSent] = await Promise.all([
    getUserProfileForAppwriteUser(user, getAuthenticatedUser), hasVerificationEmail(user),
  ]);

  return NextResponse.json({
    authenticated: true,
    user: toSerializableUser(user),
    profile: toPublicProfile(profile),
    verificationEmailSent,
  });
}
