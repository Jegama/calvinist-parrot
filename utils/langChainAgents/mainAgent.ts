// utils/langChainAgents/mainAgent.ts

import { createAgent } from "langchain";
import { createParrotChatModel } from "./chatModel";
import { toolsArray } from "./tools";
import { userMemoryRecallTool } from "./tools/userMemoryRecallTool";
import { bibleCommentaryTool } from "./tools/bibleCommentaryTool";
import { bibleCrossReferencesTool } from "./tools/bibleCrossReferencesTool";
import { getStudyBibleTools } from "./tools/studyBibleMcpTools";
import { getMemoryStore } from "@/lib/langGraphStore";

const model = createParrotChatModel();

// Get the shared memory store for long-term cross-thread memories
const memoryStore = getMemoryStore();

// Signed-in MCP shares the research tools with the full app workflow.
type ProfileAccess = "account" | "none";
type Workflow = ReturnType<typeof createAgent>;
const workflows: Partial<Record<ProfileAccess, Promise<Workflow>>> = {};
let studyTools: ReturnType<typeof getStudyBibleTools> | undefined;

async function initParrotWorkflow(profileAccess: ProfileAccess) {
    const mcpTools = await (studyTools ??= getStudyBibleTools());
    const allTools = [...toolsArray, ...mcpTools];
    if (profileAccess === "none") {
        return createAgent({ model, tools: allTools.filter(tool => tool.name !== userMemoryRecallTool.name) });
    }
    return createAgent({ model, tools: allTools, store: memoryStore });
}

export function getParrotWorkflow(profileAccess: ProfileAccess = "account") {
    return workflows[profileAccess] ??= initParrotWorkflow(profileAccess);
}

let guestWorkflow: ReturnType<typeof createAgent> | undefined;

export function getMcpGuestWorkflow() {
    guestWorkflow ??= createAgent({
        model: createParrotChatModel(process.env, true),
        tools: [bibleCommentaryTool, bibleCrossReferencesTool],
    });
    return guestWorkflow;
}

// Backward compatibility: synchronous export for callers that don't use MCP tools.
// This creates the agent with only the static tools. Prefer getParrotWorkflow() instead.
export const parrotWorkflow = createAgent({
    model,
    tools: toolsArray,
    store: memoryStore,
});
