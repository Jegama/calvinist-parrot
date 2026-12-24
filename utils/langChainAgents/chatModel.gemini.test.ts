import { HumanMessage } from "@langchain/core/messages";
import { createAgent, tool } from "langchain";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { createParrotChatModel } from "./chatModel";

const { upsert } = vi.hoisted(() => ({ upsert: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: { providerCallAttempt: { upsert, createMany: vi.fn() } } }));

function geminiStream(parts: object[]) {
  const events = parts.map((part, index) => {
    const candidate = { index: 0, content: { role: "model", parts: [part] }, finishReason: index === parts.length - 1 ? "STOP" : undefined };
    return `data: ${JSON.stringify({ candidates: [candidate], modelVersion: "fixture-helium", usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, thoughtsTokenCount: 3, totalTokenCount: 19 } })}\n\n`;
  });
  return new Response(events.join(""), { headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => vi.unstubAllGlobals());

it("streams a Helium answer after a signed tool call", async () => {
  const model = createParrotChatModel({ PARROT_AGENT_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
  const functionCall = { name: "lookupScripture", args: { reference: "Psalm 23:1" } };
  const signedCall = { functionCall, thoughtSignature: "fixture-signature" };
  const verse = "The Lord is my shepherd.";
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(geminiStream([signedCall]))
    .mockResolvedValueOnce(geminiStream([{ text: "The Lord " }, { text: "is my shepherd." }]));
  vi.stubGlobal("fetch", fetchMock);

  const lookup = vi.fn<(input: { reference: string }) => Promise<string>>(async () => verse);
  const agent = createAgent({
    model,
    tools: [tool(lookup, {
      name: "lookupScripture",
      description: "Look up the requested Bible passage.",
      schema: z.object({ reference: z.string() }),
    })],
  });

  const stream = await agent.stream({ messages: [new HumanMessage("Show me Psalm 23:1.")] }, {
    streamMode: ["updates", "messages", "custom"], configurable: { chatUsage: { operationId: "fixture-turn" } },
  });
  let answer = "";
  for await (const [mode, chunk] of stream) {
    if (mode !== "messages") continue;
    const [message, metadata] = chunk;
    if (metadata.langgraph_node !== "tools") answer += message.text;
  }

  expect(answer).toBe(verse);
  expect(lookup).toHaveBeenCalledOnce();
  expect(lookup.mock.calls[0][0]).toEqual(functionCall.args);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const receipts = upsert.mock.calls.map(([write]) => write.create).filter(receipt => receipt.outcome !== "started");
  expect(receipts).toHaveLength(2);
  for (const receipt of receipts) expect(receipt).toMatchObject({
    operationId: "fixture-turn", inputTokens: 12, outputTokens: 7, thinkingTokens: 3,
    returnedModel: "fixture-helium", outcome: "success",
  });
  const requests = fetchMock.mock.calls.map(([input, init]) => new Request(input, init));
  for (const request of requests) {
    expect(new URL(request.url).pathname).toMatch(/\/models\/gemini-helium:streamGenerateContent$/);
  }
  const followUp = await requests[1].json();
  expect(followUp.contents).toEqual(expect.arrayContaining([
    expect.objectContaining({ parts: [signedCall] }),
    expect.objectContaining({ parts: [{ functionResponse: { name: "lookupScripture", response: { result: verse } } }] }),
  ]));
});

it("withholds final output usage when a Gemini stream ends after a nonterminal billing snapshot", async () => {
  upsert.mockClear();
  const model = createParrotChatModel({ PARROT_AGENT_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
  const event = {
    candidates: [{ index: 0, content: { role: "model", parts: [{ text: "Part" }] } }],
    modelVersion: "fixture-helium", usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16 },
  };
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(
    `data: ${JSON.stringify(event)}\n\n`, { headers: { "Content-Type": "text/event-stream" } },
  )));
  await expect(model.invoke("Hello")).rejects.toThrow("The provider stream ended before its final event.");
  expect(upsert.mock.lastCall?.[0].create).toMatchObject({
    inputTokens: 12, outputTokens: null, outcome: "provider_error", returnedModel: "fixture-helium",
  });
});

it("keeps a fragmented billing snapshot when the Gemini connection fails", async () => {
  upsert.mockClear();
  const model = createParrotChatModel({ PARROT_AGENT_PROVIDER: "gemini", GEMINI_API_KEY: "test-key" });
  const event = {
    modelVersion: "fixture-α", usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 2 },
    candidates: [{ content: { parts: [{ text: "Part" }] } }],
  };
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify(event)}\r\n\r\n`);
  const split = bytes.indexOf(0xce) + 1; // Inside the model name's UTF-8 character.
  const chunks = [bytes.slice(0, split), bytes.slice(split)];
  const body = new ReadableStream({
    pull(controller) {
      const chunk = chunks.shift();
      if (chunk) controller.enqueue(chunk);
      else controller.error(new Error("connection lost"));
    },
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
  await expect(model.invoke("Hello")).rejects.toThrow("connection lost");
  const settled = upsert.mock.calls.map(([write]) => write.create).filter(row => row.outcome !== "started");
  expect(settled).toMatchObject([{
    inputTokens: 12, outputTokens: null, outcome: "provider_error", returnedModel: "fixture-α",
  }]);
});
