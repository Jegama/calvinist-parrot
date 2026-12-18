import { describe, expect, it, vi } from "vitest";
import { getLogStats } from "./prayerFocus";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ default: { journalEntry: { findMany } } }));

describe("Heritage monthly review", () => {
  it("recognizes both confession and wrongdoing, counts each once and preserves prior entries", async () => {
    findMany.mockResolvedValueOnce([
      { category: "ADMONITION", aiOutput: { call2: {
        tagReviewVersion: 2,
        tags: { heartIssue: ["Dishonesty"], virtue: ["Honesty"], developmentalArea: ["Responsibility"] },
      } } },
      { category: "NURTURE", aiOutput: { call2: { tags: { virtue: ["Kindness", "Kindness"], heartIssue: ["Anger"] } } } },
      { category: "ADMONITION", aiOutput: { call2: { tags: { virtue: ["Honesty"], heartIssue: [] } } } },
      { category: "NURTURE", aiOutput: { call2: { tags: { virtue: ["Honesty"] } } } },
    ]);
    const stats = await getLogStats("child-1");
    expect(stats).toEqual({
      admonitionCount: 2, nurtureCount: 2, pendingTagReviews: 0,
      topHeartIssues: ["Dishonesty"], topVirtues: ["Honesty", "Kindness"], topDevelopmentalAreas: ["Responsibility"],
    });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { subjectMemberId: "child-1", entryType: "DISCIPLESHIP", entryDate: { gte: expect.any(Date) } },
    }));
  });

  it("counts the moment but excludes unreviewed suggestions and tolerates incomplete logs", async () => {
    findMany.mockResolvedValueOnce([
      { category: "ADMONITION", aiOutput: { call2: {
        tagReviewVersion: 0,
        tags: { heartIssue: ["Anger"], virtue: ["Honesty"], developmentalArea: ["Communication"] },
      } } },
      { category: "NURTURE", aiOutput: null },
      { category: "NURTURE", aiOutput: { call2: null } },
    ]);
    expect(await getLogStats("child-1")).toEqual({
      nurtureCount: 2, admonitionCount: 1, pendingTagReviews: 1,
      topHeartIssues: [], topVirtues: [], topDevelopmentalAreas: [],
    });
  });
});
