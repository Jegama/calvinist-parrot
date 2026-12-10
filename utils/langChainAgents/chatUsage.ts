import { randomUUID } from "node:crypto";
import { createParser } from "eventsource-parser";
import { getConfig } from "@langchain/langgraph";
import { AsyncCaller, type AsyncCallerCallOptions, type AsyncCallerParams } from "@langchain/core/utils/async_caller";
import { reserveMcpGuestAttempt } from "@/lib/mcp/guest-budget";
import type { ModelSpec } from "@/lib/parrot-ai";
import { startUsageAttempt, recordUsageAttempt, type UsageContext } from "@/lib/provider-usage";

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

// LangChain's network caller retries request setup before exposing the provider
// stream. Observe each invocation inside its existing retry/backoff boundary.
export class ChatUsageCaller extends AsyncCaller {
  private readonly mcpGuest: boolean;

  constructor(
    private spec: ModelSpec,
    private stage: "agent" | "ccel_embedding" = "agent",
    options: AsyncCallerParams & { mcpGuest?: boolean } = {},
  ) {
    super(options);
    this.mcpGuest = options.mcpGuest === true;
  }

  override call<Args extends unknown[], Result>(callable: (...args: Args) => Promise<Result>, ...args: Args) {
    return this.callWithOptions({}, callable, ...args);
  }

  override callWithOptions<Args extends unknown[], Result>(
    options: AsyncCallerCallOptions, callable: (...args: Args) => Promise<Result>, ...args: Args
  ): Promise<Result> {
    // A standalone invocation can incur spend without an originating submission.
    const origin = fields(getConfig()?.configurable?.chatUsage);
    const context: UsageContext = {
      feature: "chat", stage: this.stage,
      operationId: typeof origin.operationId === "string" ? origin.operationId : randomUUID(),
    };
    let retry = origin.isRetry === true;
    return super.callWithOptions(options, async () => {
      const attempt = startUsageAttempt({ ...context, isRetry: retry }, this.spec);
      retry = true;
      // The guest workflow only uses local Bible lookup tools. Every paid
      // model step and network retry crosses this boundary separately.
      if (this.mcpGuest) {
        await reserveMcpGuestAttempt(attempt);
      }
      const started = this.mcpGuest ? Promise.resolve() : recordUsageAttempt(attempt, "started", 0);
      return observeProviderCall(attempt, () => callable(...args), started);
    });
  }
}

async function observeProviderCall<Result>(
  attempt: ReturnType<typeof startUsageAttempt>, call: () => Promise<Result>, started: Promise<void>,
) {
  // An abort can win the race before LangChain starts consuming the SDK
  // iterator. Keep an unknown-usage receipt even in that case.
  let model: string | undefined;
  let usage: Record<string, unknown> = {};
  let completed = false;
  const observe = (value: unknown) => {
    const event = fields(value);
    // Anthropic splits billing between message_start and message_delta.
    // Gemini sends cumulative snapshots. OpenAI sends a terminal response.
    const body = fields(event.response ?? (typeof event.message === "object" ? event.message : event));
    const modelName = body.model ?? body.modelVersion;
    if (typeof modelName === "string") model = modelName;
    const counters = body.usage ?? body.usageMetadata;
    if (counters) {
      usage = { ...usage, ...fields(counters) };
      // message_start reports a provisional output count, even when the
      // provider later generates paid output before the client disconnects.
      if (event.type === "message_start") delete usage.output_tokens;
    }
    if (typeof body.service_tier === "string") usage.service_tier = body.service_tier;
    if (event.type === "message_stop" || event.type === "response.completed") completed = true;
    if (attempt.provider === "gemini" && Array.isArray(body.candidates) &&
      body.candidates.some(candidate => Boolean(fields(candidate).finishReason))) completed = true;
  };
  const observeError = (error: unknown) => {
    observe(error);
    const envelope = fields(error);
    if (envelope.error) observe(envelope.error);
    if (Array.isArray(envelope.errorDetails)) envelope.errorDetails.forEach(observe);
  };
  const persist = async (success: boolean) => {
    const durationMs = Date.now() - attempt.startedAt.getTime();
    await started;
    await recordUsageAttempt(attempt, success ? "success" : "provider_error", durationMs, model, usage);
  };
  try {
    const result = await call();
    if (attempt.provider === "gemini" && result instanceof Response) {
      return observeGeminiResponse(result, observe, () => completed, success => {
        // A nonterminal snapshot prices only the output received so far.
        if (!completed) delete usage.candidatesTokenCount;
        return persist(success);
      }) as Result;
    }
    if (!result || typeof result !== "object" || !(Symbol.asyncIterator in result)) {
      observe(fields(result).response ?? result);
      if (attempt.stage === "ccel_embedding" && typeof usage.prompt_tokens === "number") {
        // Embeddings produce vectors and have no billable output tokens.
        usage.completion_tokens = 0;
      }
      await persist(true);
      return result;
    }
    // Keep the SDK stream's identity and controller (used for cancellation).
    // Yield the original events and persist one receipt even if the consumer stops.
    const stream = result as AsyncIterable<unknown>;
    const iterator = stream[Symbol.asyncIterator].bind(stream);
    stream[Symbol.asyncIterator] = async function* () {
      let finished = false;
      try {
        for await (const event of { [Symbol.asyncIterator]: iterator }) {
          observe(event);
          yield event;
        }
        // An upstream disconnect can look like ordinary EOF to the SDK.
        // Propagate it before the chat handler saves any partial tokens as a reply.
        if (!completed) throw new Error("The provider stream ended before its final event.");
        finished = true;
      } catch (error) {
        observeError(error);
        throw error;
      } finally {
        await persist(finished);
      }
    };
    return result;
  } catch (error) {
    observeError(error);
    await persist(false);
    throw error;
  }
}

// ChatGoogle's retry boundary returns HTTP headers. Inspect the SSE records
// inline so LangChain receives the original bytes, including thought signatures.
function observeGeminiResponse(
  response: Response, observe: (event: unknown) => void,
  completed: () => boolean, persist: (success: boolean) => Promise<void>,
) {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  const parser = createParser({ onEvent: ({ data }) => {
    if (data !== "[DONE]") observe(JSON.parse(data));
  } });
  let receipt: Promise<void> | undefined;
  // Cancellation can race a pending read.
  const finish = (success: boolean) => receipt ??= persist(success);
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader?.read();
        if (!chunk || chunk.done) {
          parser.feed(decoder.decode());
          if (!completed()) throw new Error("The provider stream ended before its final event.");
          await finish(true);
          controller.close();
          return;
        }
        parser.feed(decoder.decode(chunk.value, { stream: true }));
        controller.enqueue(chunk.value);
      } catch (error) {
        await finish(false);
        controller.error(error);
        await reader?.cancel(error);
      }
    },
    async cancel(reason) {
      await Promise.all([finish(false), reader?.cancel(reason)]);
    },
  });
  return new Response(body, { headers: response.headers, status: response.body ? response.status : 200 });
}
