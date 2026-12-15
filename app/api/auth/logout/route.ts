import { NextResponse } from "next/server";
import { chatLogoutCookie, chatLogoutMaxAge } from "@/lib/question-draft";

import {
  clearAppwriteSessionCookie,
  discardAppwriteSession,
  getSessionCookieValue,
} from "@/lib/appwrite/server";

export async function POST() {
  const sessionSecret = await getSessionCookieValue();

  if (sessionSecret) await discardAppwriteSession(sessionSecret);

  const response = NextResponse.json({ success: true });
  clearAppwriteSessionCookie(response);
  response.cookies.set(chatLogoutCookie, crypto.randomUUID(), {
    path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: chatLogoutMaxAge,
  });
  return response;
}
