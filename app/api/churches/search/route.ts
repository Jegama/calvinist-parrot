import { NextResponse } from "next/server";
import { z } from "zod";
import { discoveryWebsite } from "@/lib/church-evaluation/website";

const searchResults = z.array(z.object({
  place_id: z.union([z.number(), z.string().trim().min(1)]),
  display_name: z.string().nullish(),
  lat: z.string().nullish(),
  lon: z.string().nullish(),
  name: z.string().nullish(),
  osm_type: z.string().optional(),
  osm_id: z.number().optional(),
  address: z.object({
    house_number: z.string().trim().nullish().catch(null),
    road: z.string().trim().nullish().catch(null),
    city: z.string().optional(),
    town: z.string().optional(),
    village: z.string().optional(),
    state: z.string().optional(),
    country: z.string().optional(),
    church: z.string().optional(),
    place: z.string().optional(),
  }).nullish(),
  extratags: z.object({
    website: z.string().trim().nullish().catch(null),
    "contact:website": z.string().trim().nullish().catch(null),
  }).nullish().catch(null),
}));

const USER_AGENT =
  process.env.NOMINATIM_USER_AGENT ?? "CalvinistParrotChurchFinder/1.0 (contact@calvinistparrot.local)";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const city = searchParams.get("city");
  const state = searchParams.get("state");
  const country = searchParams.get("country") ?? "USA";

  if (!city) {
    return NextResponse.json({ error: "city query parameter is required" }, { status: 400 });
  }

  const queryParts = ["churches", city];
  if (state) queryParts.push(state);
  if (country) queryParts.push(country);
  const query = queryParts.join(" ");

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", "10");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("extratags", "1"); // Request extra tags including website

  try {
    const response = await fetch(url.toString(), {
      headers: { "User-Agent": USER_AGENT },
    });

    const parsed = response.ok ? searchResults.safeParse(await response.json()) : null;
    if (!parsed?.success) {
      return NextResponse.json({ error: "Search service unavailable" }, { status: 502 });
    }

    const results = parsed.data.map((item) => {
      const latitude = Number.parseFloat(item.lat ?? "");
      const longitude = Number.parseFloat(item.lon ?? "");
      const website = [item.extratags?.website, item.extratags?.["contact:website"]]
        .find(value => value && discoveryWebsite(value)) ?? null;

      const { address } = item;
      const city = address?.city || address?.town || address?.village;
      const street = [address?.house_number, address?.road].filter(Boolean).join(" ");
      const fallback = street ? [street, city, address?.state].filter(Boolean).join(", ") : null;

      return {
        id: String(item.place_id),
        name: item.name ?? item.address?.church ?? item.address?.place ?? item.display_name ?? "Unknown",
        displayName: item.display_name?.trim() || fallback,
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        address: {
          city,
          state: item.address?.state,
          country: item.address?.country,
        },
        website,
        osmType: item.osm_type,
        osmId: item.osm_id,
      };
    });

    return NextResponse.json(results);
  } catch (error) {
    console.error("Church search failed", error);
    return NextResponse.json({ error: "Unable to search for churches" }, { status: 500 });
  }
}
