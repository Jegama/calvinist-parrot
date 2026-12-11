# Parrot Chat API

## Overview

Parrot Chat is Calvinist Parrot's primary conversational API. The current implementation uses a LangGraph agent that can maintain conversation context, call theological research tools, stream intermediate progress, and produce a pastorally oriented final response.

The stable API is organized around chat resources:

- Create a chat
- Read a chat and its message history
- Send a message and receive a newline-delimited JSON stream
- Stop an in-progress request

The former `/api/parrot-chat` endpoint remains available as a deprecated compatibility route. New integrations should use the `/api/v1/chats` resources.

## API Reference

The generated contract is the source of truth for paths, request and response schemas, status codes, examples, and streaming event shapes:

- [Interactive API reference](/api/v1/docs)
- [OpenAPI 3.1 document](/api/v1/openapi.json)

The interactive reference also describes the required `application/x-ndjson` stream handling and request identifiers used for retries, conflict detection, and cancellation.

## Using an MCP client

For direct setup in ChatGPT, Codex, or Claude and the latest hosted service check, see [Connect to Parrot](/connect).

Connect a remote Streamable HTTP client to `/api/mcp` on the Parrot deployment. The public direct endpoint is `https://www.calvinistparrot.com/api/mcp`. For the Claude guest connector, use `https://www.calvinistparrot.com/api/mcp/claude`. Run `tools/list` to see the current input schemas and tool annotations. `find_churches` and `get_church` work without an account. `ask_parrot` sends the question through the Parrot chat service and returns the final answer with its inline citations. If the research tools supplied separate source summaries, the response includes them in `sources`. Each guest question has its own 24-hour retry window. Ask a new, self-contained question for a follow-up.

For saved follow-ups on the direct endpoint, connect your Parrot account and grant the `chat.write` scope. A connected account can send up to 20 chat requests per minute. Every authorized question appears in that account’s chat history and returns a reference, including when `saveConversation` is false or omitted. Set it to true to require a signed-in caller. The website displays saved MCP threads as read-only and allows their owner to delete them. Generate a fresh random UUIDv4 `requestId` per question. Keep that ID and any input `conversationRef` private and available before sending the request.

If the signed-in answer is missing after two minutes, or the client reports a timeout sooner, call `get_parrot_answer` immediately with the original `requestId`. For a follow-up, include the same `conversationRef`. This read-only tool returns the saved answer and citations on completion. A `pending` result means the question is on file. An `unavailable` result means the account has no visible turn for those identifiers, which can also happen before the first save. For either result, check every 30 seconds for up to two additional minutes. Stop when the normal answer arrives, the lookup returns a completed, failed or stopped turn, or the session ends. Report a failed or stopped turn to the user. If the window expires, tell the user the answer could not be retrieved and point them to the conversation in their signed-in Parrot history.

The two-minute threshold is a suggested client policy. Hosts control their own timers. On a host without automatic polling, ask it to “check the last Parrot answer” in the same client conversation. This action looks up the original turn without submitting another question or incurring a model charge.

### Checking a client connection

Use two test accounts and a deployment with OAuth and guest chat enabled. These checks can incur model usage. Run account checks on the direct endpoint. On the guest-only Claude endpoint, verify that save and resume return guest-only errors without a sign-in prompt. Record the client version, deployment, and observed result. ChatGPT and Claude require access to custom remote connectors in the chosen workspace. Codex needs a configured HTTP MCP server. A client that can browse the anonymous directory still needs a successful OAuth consent and follow-up check before private chat can be marked as working. Live verification is tracked in [issue #107](https://github.com/Jegama/calvinist-parrot/issues/107).

| Check | Action and expected result |
| --- | --- |
| Guest question | With no account connected, ask “What does it mean to show patience?” Save the answer and confirm the original Scripture citations are present. Repeat the identical call with its original `requestId`. Expect the same answer and no `conversationRef`. |
| Saved follow-up | Connect account A, consent to `chat.write`, and ask the same question with a new `requestId` and `saveConversation` set to `true`. Ask “How could I practice it?” using the returned `conversationRef` and another new UUID. Expect a response in the original conversation. |
| Isolation and expiry | Connect account B and try account A's reference. Expect an error without any of A's transcript. Revoke account A's grant and retry with its former token. Expect an authorization error and a new sign-in flow before private chat resumes. |
| Saved directory reads | Call `find_churches` with a city or denomination and `pageSize` set to `2`. Expect at most two saved evaluated churches. If `hasMore` is true, increment `page`. Open one returned `id` with `get_church` and a fresh UUID `operationId`. Check its latest evaluation and supporting links. Reuse the same `operationId` for a retry. |
| Empty and missing results | Search for a city absent from the saved directory. Expect an empty `items` list and `hasMore` set to `false`. A missing church ID returns a tool error. |

## How It Works

### Chat initialization

A chat can begin with a question alone or with an existing question-and-answer pair, such as a result carried forward from Parrot QA. The server stores the initial transcript and returns stable identifiers that clients can use for navigation and subsequent requests.

### Conversation continuation

Each new message is evaluated with the stored transcript and the user's effective denominational preference. The agent may call research tools, publish progress events, stream the answer in chunks, and persist the completed turn for future context.

Every submitted turn has a request identifier. This makes retries explicit, prevents competing requests from silently overwriting one another, and gives the stop endpoint a precise request to cancel.

### Research tools and sources

The LangGraph agent can consult approved theological resources and report both temporary tool progress and persistent tool summaries. Source material that should remain visible in the transcript is returned as part of the documented stream rather than through a separate undocumented response channel.

### Memory extraction and personalization

After a response completes, a background process can extract conservative pastoral context from the conversation. Examples include spiritual maturity, ministry context, preferred answer depth, church involvement, Gospel-presentation history, and the kinds of doctrinal questions the person has asked.

Memory extraction does not block the response stream. Failures are logged without failing the completed answer, and weak signals do not overwrite established preferences. Stored memory remains scoped to the resolved conversation actor.

## Identity and Privacy

Identity is resolved by the server. Signed-in users are identified through the Appwrite session cookie, while guests receive a server-managed `guestId` cookie. Registering a new account or signing in with a password transfers eligible guest chats from the current browser into that account.

The v1 API does not accept a caller-supplied `userId`. Browser clients should include credentials normally, and server integrations should retain the cookies returned for the conversation actor. Chat history access is checked against that resolved actor, and internal ownership identifiers are not part of the public response contract.

The website sends new chat operations through its own first-party routes. Public clients continue to use the documented v1 endpoints with the same cookies, request identifiers and ownership checks. Analytics records the server entry point and actor when each chat or submission is created. Signing in later preserves the attribution of earlier turns.

### Sharing a conversation on the website

Open a saved conversation and choose **Share**. Guests will see account options. To keep a guest conversation, create an account in the same browser or sign in with your password, then reopen the chat from your history.

Choose **Create link** to share a read-only snapshot. Save the link when it appears. Only the signed-in owner can create, replace, or revoke it. Replacing it captures the latest questions and replies and disables the previous link. Links expire after 30 days. A reader can select **Continue in my account** to keep an independent copy, including after signing in or registering. Review the transcript for personal details before sharing. [Privacy policy](/privacy-policy)

## Theological Commitments

Denominational modes affect secondary doctrines while sharing non-negotiable commitments: the Trinity; God's holy, sovereign, loving, and just character; the inspiration, inerrancy, and authority of Scripture; Christ's true deity and humanity; the incarnation and virgin birth; the necessity and sufficiency of Christ's atonement; the historical death, burial, and bodily resurrection of Christ; justification by grace alone through faith alone in Christ alone; Christ's bodily return; final judgment; and the renewal of all things.

The supported modes are Reformed Baptist (default), Presbyterian, Wesleyan, Lutheran, Anglican, Pentecostal or Charismatic, and Non-Denominational Evangelical.

The former Counsel of Three Q&A workflow is retired. Its endpoints return HTTP `410 Gone`; use this chat API for new integrations. See the [Q&A migration guide](/documentation-parrot-qa).
