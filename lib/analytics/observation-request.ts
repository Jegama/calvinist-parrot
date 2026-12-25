export function rejectInvalidObservation(request: Request) {
  // Browsers set Fetch Metadata from the actual navigation origin. Behind a
  // reverse proxy the Next.js request URL can have a different internal host.
  const site = request.headers.get("sec-fetch-site");
  const sameOrigin = site ? site === "same-origin" : request.headers.get("origin") === new URL(request.url).origin;
  if (!sameOrigin) {
    return new Response(null, { status: 403 });
  }
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return new Response(null, { status: 415 });
  }
}
