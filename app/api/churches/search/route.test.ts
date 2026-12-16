import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

async function search(data: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(data)));
  return GET(new Request("https://parrot.example/api/churches/search?city=Harbor"));
}

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  { data: { error: "Provider unavailable" } },
  { data: [{ place_id: 1 }, { error: "No place identifier" }] },
])("distinguishes an invalid search response from a successful empty search", async ({ data }) => {
  const response = await search(data);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "Search service unavailable" });
});

it("preserves a successful empty result", async () => {
  const response = await search([]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([]);
});

it("keeps candidates without websites alongside candidates with contact websites", async () => {
  const response = await search([
    { place_id: 1, name: "Harbor Chapel" },
    { place_id: "2", name: "Hill Church", extratags: { website: " ", "contact:website": "hill.example" } },
    { place_id: 3, name: "Grove Church", extratags: { website: "grove.example", "contact:website": false } },
    { place_id: 4, name: "Park Church", extratags: { website: "unknown", "contact:website": "park.example" } },
    { place_id: 5, name: "Lake Chapel", extratags: { website: "not a website" } },
  ]);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject([
    { id: "1", name: "Harbor Chapel", website: null },
    { id: "2", name: "Hill Church", website: "hill.example" },
    { id: "3", name: "Grove Church", website: "grove.example" },
    { id: "4", name: "Park Church", website: "park.example" },
    { id: "5", name: "Lake Chapel", website: null },
  ]);
});

it("distinguishes same-name churches by street even when display names are unavailable", async () => {
  const common = { name: "Harbor Chapel", address: { city: "Meadow", state: "North", road: "Coast Road" } };
  const response = await search([
    { ...common, place_id: 1, address: { ...common.address, house_number: "72A" } },
    { ...common, place_id: 2, address: { ...common.address, house_number: "27" }, display_name: "   " },
    { ...common, place_id: 3, display_name: "Harbor Chapel, 18 Coast Road, Meadow, North" },
  ]);
  expect(await response.json()).toMatchObject([
    { displayName: "72A Coast Road, Meadow, North" },
    { displayName: "27 Coast Road, Meadow, North" },
    { displayName: "Harbor Chapel, 18 Coast Road, Meadow, North" },
  ]);
});
