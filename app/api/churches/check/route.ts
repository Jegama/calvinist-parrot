import { NextResponse } from "next/server";
import { checkSubmission } from "@/lib/church-evaluation/submission";
import { normalizeChurchWebsite } from "@/lib/church-evaluation/website";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const websiteInput = searchParams.get("website");

  if (!websiteInput) {
    return NextResponse.json({ error: "website parameter is required" }, { status: 400 });
  }

  const site = normalizeChurchWebsite(websiteInput);
  if (!site) return NextResponse.json({ error: "Invalid website URL" }, { status: 400 });

  try {
    const join = request.headers.get("X-Church-Progress") === "join";
    return NextResponse.json(await checkSubmission(site, join), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Error checking church existence:", error);
    return NextResponse.json({ error: "Failed to check church existence" }, { status: 500 });
  }
}
