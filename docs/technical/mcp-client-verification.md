# Hosted Parrot client verification

On November 27, 2026 (America/Chicago), we tested `https://www.calvinistparrot.com/api/mcp` against the production revision `3a1fd2e`. The [setup guide](../../app/connect/page.tsx), [local HTTP and analytics check](mcp-analytics-check.md), and [directory submission record](mcp-directory-listings.md) have separate verification scopes.

| Client | Fresh setup and observed outcome |
| --- | --- |
| Codex CLI 0.172.0-alpha.2 | Added `parrot` with the published command in an empty client configuration. The Codex app server discovered all three tools. Through its native `mcpServer/tool/call`, a guest received a two-sentence answer citing Ephesians 2:8–10, Romans 3:27–28, Titus 3:5, Galatians 5:6 and James 2:17. It returned no `conversationRef`. Codex listed evaluated churches in three cities and opened the saved evaluation for Christ the King Presbyterian Church in Houston, with four supporting links. |
| ChatGPT web | This environment displayed “Domain forbidden” before setup. A user subsequently reached Parrot’s consent page from ChatGPT. Parrot rejected the default `openid email chat.write` request. Regression tests verify that Parrot now accepts that request and approves `openid chat.write`. Completing authorization and exercising the tools in native ChatGPT still need verification. [Consent fix](https://github.com/Jegama/calvinist-parrot/pull/132) |
| Claude web | This environment returned `ERR_TUNNEL_CONNECTION_FAILED` before the connector setup screen. Setup, tool permissions, citations and account continuation in the native UI remain unverified. |

On November 28, the operator verified signed-in ChatGPT and guest Claude against the direct, mixed-auth server. A fresh test of the new guest-only `/api/mcp/claude` URL in native Claude is pending deployment. The steps for that listing are in the [reviewer guide](mcp-directory-listings.md#anthropic-submission). [Operator’s native client results](https://github.com/Jegama/calvinist-parrot/issues/107#issuecomment-7249528528)

The initial guest question failed before a conversation or provider attempt was created. After adding the missing production-only `MCP_SECRET` and redeploying the same revision, retrying the original question and UUID succeeded. The private call issued an authentication challenge. The first `codex mcp login parrot --scopes chat.write` stopped at issuer validation. Production advertised the custom-domain Appwrite issuer, discovery reported the regional issuer and an empty scope list, and the Appwrite project had its OAuth server disabled. After enabling OAuth in Appwrite and redeploying the same production revision with the matching regional issuer, Parrot and Appwrite advertised the same issuer and the `chat.write` scope. A fresh Codex login requested `chat.write` explicitly with S256 PKCE and the canonical MCP resource. The authorization endpoint redirected the client to Parrot’s signed-out consent page (HTTP 200). Public tool discovery returned all three tools, and an invalid test bearer returned HTTP 401 with the resource metadata challenge. See the [authorization guide](mcp-authorization.md).

A dedicated, unprivileged production test account then approved the Codex grant. Codex exchanged the code for tokens, saved a question on James 1:19 in 14.77 seconds and returned a conversation reference. A second call used that reference to ask how to practice the teaching during a disagreement. It returned a cited answer in 10.51 seconds (Proverbs 18:13 and James 1:19–20). An authenticated read of the original chat contained both submitted questions and both exact returned replies. After the test, Appwrite accepted revocation of the temporary refresh and access tokens. The same access token went from HTTP 200 to HTTP 401 on the MCP endpoint, and Codex logged out. The account and its two-turn chat remain in production analytics.

## December 5, 2026 voice follow-up

An initial signed-in question reached ChatGPT voice over CarPlay and was read aloud. The next question continued the same Parrot conversation. The reporter heard ChatGPT say it was still waiting and later found the follow-up in Parrot history. A read-only production check matched exactly one signed-in follow-up, its provider receipts and its saved reply using the original operation. All times below are UTC. [Incident #160](https://github.com/Jegama/calvinist-parrot/issues/160)

| Stage | Time | Evidence |
| --- | --- | --- |
| Follow-up submission | 00:11:22.293 | Database transaction start for the MCP submission receipt. |
| Stored answer timestamp | 00:11:22.363 | The handler assigns transcript ordering timestamps from the start of streaming plus a sequence number. |
| Model work | 00:11:22.367–00:12:05.218 | Four successful agent-stage provider receipts. The interval spans the earliest start through the last start plus its measured duration. This operation has zero title-stage receipts. |
| Reply persistence | 00:12:05.339 | The committed transaction that saved the answer and reply receipt started 43.046 seconds after the submission transaction. PostgreSQL commit timestamp tracking was disabled, so the exact commit time is unavailable. |
| Voice still waiting | 00:14:28 | Reporter’s ChatGPT transcript, approximately 2 minutes 23 seconds after the reply transaction started. The reporter heard no follow-up answer before the call ended. |

Persistence is the last confirmed server stage for this production request. Vercel’s one-day runtime-log retention had expired by the December 9 investigation. For the ChatGPT client team, the remaining question is whether the tool response reached the active session, whether the client recorded a timeout or cancellation, and whether voice queued or played the answer. The available evidence leaves the MCP return and each subsequent stage open. [Chat handler](../../lib/api/handlers/chat.ts) · [Reply receipt](../../lib/chat-analytics.ts)

### Controlled reproduction and recovery

On December 9, a Streamable HTTP SDK client used the real MCP route, a fixture OAuth identity, a fixture model and local PostgreSQL. It asked an initial synthetic question, then sent a follow-up using the returned conversation reference and a fresh request ID. For the lost-response case, it sent one more follow-up and held the provider open long enough to observe `pending`. The test transport consumed the server’s complete response and discarded it before SDK receipt. The host then checked the saved result using the original turn identifiers.

| Fixture turn | Agent start / end | Reply transaction start | Full MCP response at transport | Normal SDK receipt | Recovery SDK receipt |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial question | 1,482 / 1,506 ms | 1,535 ms | 1,555 ms | 1,556 ms | — |
| Ordinary follow-up | 33 / 37 ms | 49 ms | 61 ms | 61 ms | — |
| Dropped follow-up | 30 / 64 ms | 75 ms | 95 ms | Dropped | 99 ms |

Each row measures elapsed time from its own route invocation in this in-process test. The normal follow-up reached the SDK in the same conversation with its citation. The lookup returned the dropped follow-up’s saved answer. Three submitted questions produced three model dispatches. The dropped turn had one saved reply and one provider receipt after recovery.

A separate regression reproduced a Parrot-side delay on an unnamed saved conversation. Holding title generation open used to hold the follow-up tool response open after the answer had committed. With background naming, the same test receives the saved answer before the title job starts. The December 5 follow-up had no recorded title attempt, so the cause of that incident remains unresolved. [Title regression](../../lib/mcp/chat.integration.test.ts)

Cancellation also differed by negotiated MCP version. With `2025-11-25`, cancelling the SDK call ended the wait on the client. Releasing the fixture model let the server finish, and the owner’s lookup returned the saved answer. With `2026-07-28`, cancellation aborted the active HTTP request, the lookup returned `stopped`, and the turn had zero saved answers. Neither lookup dispatched a model call.

Run the regression from the repository root with a migrated local `TEST_DATABASE_URL`. The controlled host also uses a fake clock to exercise the two-minute initial wait, earlier transport timeout, 30-second checks, two-minute recovery limit and session end. These are host policies. Native ChatGPT voice controls its own timers and audio playback. For a host without polling, the signed-in user can ask it to “check the last Parrot answer.” [Recovery harness](../../tests/mcp-answer-recovery.integration.test.ts)

```sh
RUN_DATABASE_INTEGRATION_TESTS=1 npm test -- tests/mcp-answer-recovery.integration.test.ts lib/mcp/chat.integration.test.ts
```

## Directory comparison

Use Node.js 24 from the repository root to reproduce the compact output.

```sh
node scripts/examples/compare-churches.mjs
```

We compared the three Codex `find_churches` results with `/api/v1/churches` using identical city, state, page and page-size inputs. The complete ordered JSON bodies matched, including every ID, label, evaluation status and `hasMore: false`. A detail call through each channel also matched field for field, including the saved evaluation and its links. These counts are a snapshot of the evaluated directory.

| City | Evaluated | Recommended | Historic confession |
| --- | ---: | ---: | ---: |
| Bellevue, WA | 1 | 1 | 0 |
| Houston, TX | 12 | 6 | 1 |
| Sunnyvale, CA | 2 | 2 | 1 |

Three sequential Codex search calls took 2.051 seconds after discovery. Their text fields contained 3,701 UTF-8 bytes. MCP also returns the same data in `structuredContent`. The [runnable example](../../scripts/examples/compare-churches.mjs) read 3,701 uncompressed HTTP-body bytes in 1.896 seconds and returned 528 bytes of Markdown, including one saved-record link per city. Passing only the table to a model reduced the data presented by 86%. Bytes measure the content supplied to the model. Client token use depends on serialization and tokenizer. These single-run timings include network overhead. The two paths read existing evaluations, and neither invoked a new evaluation. The compact example meets this task without a dedicated CLI or skill.

## Guest chat and production analytics

Both channels received the same question about grace, faith and good works in Ephesians 2:8–10. Both answers cited the passage, identified grace as the source, faith as the means of receiving salvation, and good works as its fruit. They used different supporting verses. The direct v1 client kept its guest cookie across chat creation, the streamed message and the transcript read.

| Hosted path | Time to answer | Final answer UTF-8 bytes | Priced attempts | Estimated Parrot spend |
| --- | ---: | ---: | ---: | ---: |
| Codex `ask_parrot` | 8.922 s | 503 | 1 of 1 | $0.02093850 |
| Direct v1 create and stream | 23.054 s | 524 | 5 of 5 | $0.05557788 |

The Codex timing begins after discovery. The direct v1 timing includes creation and the stream through completion. Its stream body contained 3,243 bytes including progress. An additional transcript check confirmed the saved reply. These are individual production observations with different model work per turn. Latency and spend will vary with the question, tool calls and provider.

The production checks used only the two test turns and hashed retrieval operations. Each channel recorded one saved church retrieval, including the repeated MCP detail call. Neither appeared as a website engagement step. No new evaluation for that church was recorded within a minute of either retrieval, and there were zero associated evaluation attempts. The [local isolated check](mcp-analytics-check.md) also verified unchanged evaluation counts and zero evaluation spend by channel. Both channels recorded exactly one guest-created chat, one genuine submission, one reply and zero linked website chat steps. Codex’s turn had one priced Gemini agent call (6,424 input and 1,507 output tokens). The v1 turn included three Gemini agent calls, a Gemini title and GPT memory extraction (24,645 input and 2,353 output tokens combined). All six attempts had provider counters and a price. Neither channel recorded a paid retry. The initial failed guest call added no duplicate.
