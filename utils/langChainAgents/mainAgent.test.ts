import { describe, expect, it, vi } from "vitest";
import { createAgent } from "langchain";

vi.mock("langchain", async original => ({
  ...await original<typeof import("langchain")>(),
  createAgent: vi.fn(() => ({})),
}));
vi.mock("./chatModel", () => ({ createParrotChatModel: vi.fn(() => ({})) }));
vi.mock("@/lib/langGraphStore", () => ({ getMemoryStore: () => ({}) }));
vi.mock("./tools/studyBibleMcpTools", () => ({ getStudyBibleTools: async () => [{ name: "lookup_verse" }] }));

import { getMcpGuestWorkflow, getParrotWorkflow } from "./mainAgent";

describe("MCP model tools", () => {
  it("gives signed-in MCP the research tools and excludes the account memory tool and store", async () => {
    await getParrotWorkflow("none");
    const accountMcp = vi.mocked(createAgent).mock.lastCall?.[0];
    const names = accountMcp?.tools?.map(tool => tool.name);
    expect(names).toEqual(expect.arrayContaining(["supplementalArticleSearch", "BibleCommentary", "lookup_verse"]));
    expect(names).not.toContain("userMemoryRecall");
    expect(accountMcp?.store).toBeUndefined();

    await getParrotWorkflow();
    const web = vi.mocked(createAgent).mock.lastCall?.[0];
    expect(web?.tools).toContainEqual(expect.objectContaining({ name: "userMemoryRecall" }));
    expect(web?.store).toBeDefined();

    getMcpGuestWorkflow();
    const guest = vi.mocked(createAgent).mock.lastCall?.[0];
    expect(guest?.tools?.map(tool => tool.name)).toEqual(["BibleCommentary", "bibleCrossReferences"]);
    expect(guest?.store).toBeUndefined();
  });
});
