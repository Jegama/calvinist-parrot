import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { describe, expect, it, vi } from "vitest";
import { getJournalAdoption, recordFirstDisplay } from "@/lib/analytics/journal-adoption";
import { getEngagementReport } from "@/lib/analytics/engagement";
import { getReportingWindow } from "@/lib/analytics/period";
import { getAnalyticsMetrics } from "@/lib/analytics/metrics";

vi.mock("@/lib/prisma", () => ({ default: {} }));

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const url = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

describe.skipIf(!url)("Personal Journal adoption", () => {
  it("reconciles distinct signups, first successes, repeat days and the first observed display", async () => {
    const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    const rollback = new Error("rollback adoption fixtures");
    const window = getReportingWindow("all", undefined, new Date("2027-01-31T12:00:00Z"));
    const registeredAt = new Date("2027-01-01T12:00:00Z");
    const migration = new Date("2026-11-26T01:31:16Z");
    const verified = new Date("2026-12-26T12:00:00Z");
    const accounts = ["inactive", "failed", "deleted", "unjoined", "heritage", "late", "same", "midnight", "edge", "replay"]
      .map(name => ({ id: "private-" + name, registeredAt }));
    const at = (days: number, ms = 0) => new Date(+registeredAt + days * 86_400_000 + ms);
    try {
      await expect(db.$transaction(async tx => {
        const event = (step: string, flowId: string, occurredAt: Date) => ({
          feature: "personal_journal", step, channel: "web", flowId, occurredAt,
        });
        async function entry(name: string, ready?: Date) {
          const profile = await tx.userProfile.upsert({
            where: { appwriteUserId: "private-" + name }, update: {},
            create: { appwriteUserId: "private-" + name, displayName: "Synthetic account" },
          });
          const { id } = await tx.journalEntry.create({ data: {
            authorProfileId: profile.id, entryText: "Private fixture", createdAt: registeredAt,
            entryType: name === "heritage" ? "DISCIPLESHIP" : "PERSONAL",
          } });
          await tx.analyticsEngagementEvent.create({ data: event("saved", id, registeredAt) });
          if (ready) await tx.analyticsEngagementEvent.create({ data: event("reflection_ready", id, ready) });
          return id;
        }

        const failed = await entry("failed");
        await tx.journalEntryAI.create({ data: { entryId: failed, call1: {}, modelInfo: { status: "failed" } } });
        await tx.journalEntry.delete({ where: { id: await entry("deleted", at(1)) } });
        await entry("unjoined", at(1));
        await tx.userProfile.delete({ where: { appwriteUserId: "private-unjoined" } });
        await entry("heritage", at(1)); // A mismatched event must not override the actual entry type.
        await entry("late", at(0, -1));
        const late = await entry("late", at(7));
        const same = await entry("same", at(0));
        await entry("same", new Date("2027-01-02T05:59:59.999Z")); // New UTC date, same Chicago day.
        await entry("same", at(30));
        const first = await entry("midnight", new Date("2027-01-02T05:59:59.999Z"));
        const second = await entry("midnight", new Date("2027-01-02T06:00:00Z"));
        const edge = await entry("edge", at(7, -1));
        await entry("edge", at(30, -1));
        const replay = await entry("replay", at(1));
        await tx.analyticsEngagementEvent.createMany({
          data: [event("reflection_ready", replay, at(3)), { ...event("reflection_ready", replay, at(4)), channel: "public_api" }],
          skipDuplicates: true,
        });

        const before = await getEngagementReport(window, tx);
        const activeBefore = (await getAnalyticsMetrics(window, accounts, tx)).activation;
        const record = (name: string, id: string, visit: "original" | "return", time = at(8)) =>
          recordFirstDisplay(tx, { id: "private-" + name, registeredAt }, id, visit, time);
        expect(await record("same", first, "original")).toBe(0); // Wrong author.
        expect(await record("late", late, "return")).toBe(0);
        expect(await record("midnight", second, "original")).toBe(0);
        expect(await record("midnight", first, "original")).toBe(1);
        expect(await record("midnight", first, "return")).toBe(0);
        expect(await record("same", same, "return")).toBe(1);
        await tx.analyticsEngagementEvent.createMany({ data: [
          event("pilot_display_original", same, at(9)), // A racing tab cannot override the first display.
          event("pilot_display_return", edge, window.end),
          event("pilot_display_original", replay, at(0)), // Before ready.
        ] });

        const report = await getJournalAdoption(tx, window, accounts, migration, verified);
        expect(report.coverageFrom).toBe("2026-11-26T01:32:56.494Z");
        expect(report.cohorts).toEqual([{
          startDay: "2027-01-01", endDay: "2027-01-01", status: "complete",
          signups: 10, first: 4, firstRate: 0.4, repeat: 2, repeatRate: 0.5,
        }]);
        expect(report.display).toMatchObject({ total: 4, original: 1, onReturn: 1, unobserved: 2 });
        expect(JSON.stringify(report)).not.toMatch(/private|fixture/i);
        expect(JSON.stringify(report)).not.toContain(first);
        const withoutDisplay = await getJournalAdoption(tx, window, accounts, migration, null);
        expect(withoutDisplay).toEqual({ ...report, display: null });
        expect((await getEngagementReport(window, tx)).personal_journal).toEqual(before.personal_journal);

        // Advancing the report cutoff admits the later display, but never
        // the second entry ready at exactly 720 hours from registration.
        const later = getReportingWindow("all", undefined, at(31));
        const updated = await getJournalAdoption(tx, later, accounts, migration, verified);
        expect(updated.cohorts).toEqual(report.cohorts);
        expect(updated.display).toMatchObject({ original: 1, onReturn: 2, unobserved: 1 });

        // Earlier observations can commit later, including on the same step.
        expect(await record("midnight", first, "return", at(6))).toBe(1);
        expect(await record("midnight", first, "return", at(4))).toBe(1);
        expect(await record("midnight", first, "original", at(5))).toBe(0);
        const reordered = await getJournalAdoption(tx, window, accounts, migration, verified);
        expect(reordered.display).toMatchObject({ original: 0, onReturn: 2, unobserved: 2 });

        const metrics = await getAnalyticsMetrics(window, [...accounts, accounts[0]], tx);
        expect(metrics.activation).toEqual(activeBefore);
        expect(metrics.hero.newAccounts.current).toBe(10);
        expect(metrics.journalAdoption?.cohorts[0].signups).toBe(10);
        throw rollback;
      }, { timeout: 15000, isolationLevel: "RepeatableRead" })).rejects.toBe(rollback);
    } finally {
      await db.$disconnect();
    }
  });
});
