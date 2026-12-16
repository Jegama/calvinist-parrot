import { NextResponse } from "next/server";
import { z } from "zod";
import { submissionStatus } from "@/lib/church-evaluation/submission";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // The client sends the canonical domain. Do not strip a second www prefix.
  const domain = searchParams.get("website")?.trim().toLowerCase();
  const operation = z.uuidv4().safeParse(searchParams.get("operationId"));
  const receipt = z.uuidv4().safeParse(request.headers.get("X-Church-Receipt"));
  try {
    if (domain && operation.success && receipt.success) {
      const status = await submissionStatus(domain, operation.data, receipt.data);
      if (status) return NextResponse.json(status, { headers });
    }
    return NextResponse.json({ error: "Church evaluation not found" }, { headers, status: 404 });
  } catch {
    return NextResponse.json({ error: "Unable to check progress" }, { headers, status: 503 });
  }
}
