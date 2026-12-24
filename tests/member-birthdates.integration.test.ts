import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PATCH, POST } from "@/app/api/prayer-tracker/members/route";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
const userId = randomUUID();
const spaceId = randomUUID();
let db: PrismaClient;

vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({ requireAuthenticatedUser: async () => ({ userId, errorResponse: null }) }));

function request(method: string, body: object) {
  return new Request("http://localhost/api/prayer-tracker/members", { method, body: JSON.stringify(body) });
}

describe.skipIf(!databaseUrl)("Family Space birthdays", () => {
  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await db.prayerFamilySpace.create({ data: {
      id: spaceId, spaceName: "Household", shareCode: spaceId, createdByUserId: userId,
      members: { create: { displayName: "Parent", appwriteUserId: userId, role: "OWNER" } },
    } });
  });
  afterAll(async () => {
    await db.prayerMember.deleteMany({ where: { spaceId } });
    await db.prayerFamilySpace.delete({ where: { id: spaceId } });
    await db.$disconnect();
  });

  it("adds, edits and clears a birthday without letting invalid dates roll over", async () => {
    const created = await POST(request("POST", { displayName: "Child", birthdate: "2020-02-29" }));
    expect(created.status).toBe(201);
    const { id, birthdate } = await created.json();
    expect(birthdate).toBe("2020-02-29T00:00:00.000Z");
    const change = (day: string | null) => PATCH(request("PATCH", { memberId: id, birthdate: day }));
    expect((await change("2021-02-29")).status).toBe(400);
    const where = { id };
    expect((await db.prayerMember.findUniqueOrThrow({ where })).birthdate?.toISOString()).toBe(birthdate);
    expect(await (await change("2021-03-14")).json()).toMatchObject({ birthdate: "2021-03-14T00:00:00.000Z" });
    expect(await (await change(null)).json()).toMatchObject({ birthdate: null });
  });

  it.each(["2021-03-13T15:00:00.000Z", "2021-03-14T06:00:00.000Z"])(
    "preserves %s when the same birthday is saved again", async timestamp => {
      const member = await db.prayerMember.create({ data: {
        spaceId, displayName: "Child", isChild: true, birthdate: new Date(timestamp),
      } });
      const result = await PATCH(request("PATCH", { memberId: member.id, birthdate: "2021-03-14" }));
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({ birthdate: timestamp });
      expect(await db.prayerMember.findUniqueOrThrow({ where: { id: member.id } })).toEqual(member);
    },
  );
});
