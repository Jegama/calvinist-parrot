# Parrot directory submissions

## Submission record

| Directory | Submission on November 27, 2026 | Receipt or review ID | Review status |
| --- | --- | --- | --- |
| OpenAI | No submission made in this rollout. The public terms URL, reviewer recording, and authenticated client test are outstanding. | None | No review requested |
| Anthropic | No submission made in this rollout. The new guest-only URL needs native verification and reviewer confirmation. | None | No review requested |

The fresh hosted Codex connection returned saved churches and opened one evaluation. After the operator configured the chat secret and redeployed, Codex also received a guest answer with citations to Ephesians 2. The private call issued a sign-in challenge. After production OAuth was enabled, Codex reached Parrot’s sign-in page with the correct issuer, scope, resource and PKCE challenge. A dedicated production test account approved the Codex grant, saved a question and continued the same conversation. Its transcript matched both answers, and the revoked test credential returned HTTP 401. On November 28, native ChatGPT with an account and native Claude as a guest were also exercised against the direct endpoint. The guest-only Claude URL requires its own run. [Client results](https://github.com/Jegama/calvinist-parrot/issues/107) [Authorization configuration](./mcp-authorization.md)

Record the actual submission date, portal ID, and subsequent decision in the corresponding row. Direct setup is available independently of the directories. [Connect to Parrot](https://www.calvinistparrot.com/connect)

## Listing fields

| Field | Value |
| --- | --- |
| Display name / package name | Calvinist Parrot / `calvinist-parrot` |
| Publisher | Calvinist Parrot Ministries |
| Subtitle | Bible study and church search |
| Description | Ask a Bible or theology question and read Parrot's answer with citations from a Reformed perspective. Search the public directory by city, state, denomination, or evaluation status and read a church’s saved evaluation with its available sources. Claude handles each question as a separate guest request. The direct connector also supports signed-in follow-ups within the same Parrot conversation. Directory coverage varies by location. |
| Category | Education, if offered by the portal |
| Logo | [Parrot mark](https://www.calvinistparrot.com/Logo.png) |
| Website / setup | [Calvinist Parrot](https://www.calvinistparrot.com/) · [Connect to Parrot](https://www.calvinistparrot.com/connect) |
| Publisher / support | [Calvinist Parrot Ministries](https://www.calvinistparrotministries.org/) · [Support page](https://www.calvinistparrot.com/about) · [Product, security, and privacy contact](mailto:contact@calvinistparrotministries.org) |
| Privacy | [Calvinist Parrot privacy policy](https://www.calvinistparrot.com/privacy-policy) |
| Terms of service | A publisher-approved public HTTPS terms URL for the hosted service is still needed for OpenAI. |
| Endpoints / transport | Claude directory: `https://www.calvinistparrot.com/api/mcp/claude`. OpenAI/direct: `https://www.calvinistparrot.com/api/mcp`. Both use Streamable HTTP. |
| Authentication | Claude directory uses guest access for all three tools. The direct endpoint additionally accepts OAuth with the `chat.write` scope. |
| Initial release notes | Adds remote access to cited Parrot answers, church directory search, and saved evaluations. |

**Data handled.** The client sends the selected tool's arguments, such as a question, denomination, location filters, request IDs or a conversation reference. It receives the answer and citations or public church records. Guest questions have a 24-hour retry window. On the direct endpoint, every authenticated ask saves the turn and returns an owner-checked reference, including when `saveConversation` is false or omitted. An authenticated MCP follow-up uses its thread history. MCP excludes account profile reads, memory recall and extraction. Owners can read and delete saved MCP transcripts on the website. Appwrite validates the grant, Neon stores the data, and the configured AI and research providers process chat as described in the privacy policy. A saved directory read incurs no evaluation work. The server records an external retrieval and uses hashed caller identifiers for quota accounting. Deleting an account conversation or revoking a grant and deleting the client's copy are separate controls. [Parrot privacy and retention](https://www.calvinistparrot.com/privacy-policy) · [Authorization and revocation](./mcp-authorization.md)

## Reviewer prompts

Start with these examples. The third prompt follows the directory search. The review cases in the package add the saved conversation, authorized continuation, and three unsupported requests. They describe expected behavior. Attach the dated native-client results to each submission. [Full prompts, tools, and expected results](../../integrations/openai/.codex-plugin/plugin.json)

1. “Ask Parrot what Ephesians 2:8–10 teaches about grace. Include its citations.”
2. “Show two saved, evaluated churches from Parrot’s directory.”
3. “Open the first church’s saved evaluation. Show its status and any supporting links.”

## OpenAI submission

A verified publisher needs an organization owner or a member with **Apps Management Write** for the selected project. Package the listing and one remote MCP connection in the plugin ZIP, choose mixed authentication, and complete the domain challenge. The portal requires a public terms URL in addition to the website, support, and privacy links. Enter the dedicated reviewer login privately. Run the five positive and three negative cases in ChatGPT, supply a reviewer-accessible recording, review the tool scan, then submit and record the receipt. Publication is a separate action after approval. [Submission guide and package fields](https://developers.openai.com/plugins/deploy/submission) · [Plugins dashboard](https://platform.openai.com/plugins)

The draft uses OpenAI's supported Codex package layout. The manifest supplies the listing, five positive and three negative review cases, and release notes. The MCP declaration uses dynamic client registration and the mixed public/OAuth mode. Complete `interface.termsOfServiceURL` and `extensions.com.openai.review.demo_recording_url` with the real public URLs before review. Confirm the category and country availability in the dashboard. [Manifest](../../integrations/openai/.codex-plugin/plugin.json) · [MCP configuration](../../integrations/openai/.mcp.json)

From the repository root, enter the OpenAI plugin directory and package its manifest, MCP configuration, and logo. The ZIP is a local build artifact.

```sh
cd integrations/openai
python3 -m zipfile -c /tmp/calvinist-parrot-directory.zip .codex-plugin .mcp.json Logo.png
python3 -m zipfile -t /tmp/calvinist-parrot-directory.zip
```

The publisher should review the disclosure of theological questions and saved account transcripts against the sensitive-data and user-control requirements for its chosen countries before making the submission attestations. [OpenAI plugin guidelines, section 4](https://developers.openai.com/plugins/plugin-guidelines)

## Anthropic submission

Submit only `https://www.calvinistparrot.com/api/mcp/claude` through the paid-plan connector submission flow. Provide the publisher’s verified contact and domain, privacy and support links, applicable provider policies, and the three reviewer prompts above. Specify that all listed tools work as a guest. Section 3.D asks for a standard test account with sample data. Confirm with the reviewer how to demonstrate full coverage of this guest-only listing, using a public saved church evaluation as sample data, before attesting. [Directory portal](https://claude.ai/directory/manage/new) · [Directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)

From a fresh native Claude connection to the exact listing URL, exercise a cited Bible question, a focused follow-up as a new request, a church search, and opening its saved evaluation. Check that account save and resume requests and exhausted quotas yield a guest error without a sign-in prompt. Correlate an identical retry within the window with one generated answer, and verify the account profile is unchanged. Record the native results under [#107](https://github.com/Jegama/calvinist-parrot/issues/107) before submission. The November 28 Claude check used the mixed endpoint.

### Retention and historical profiles

The 24-hour retry window begins when Parrot accepts a guest question. At expiry, Parrot rejects that request ID even before cleanup. A daily job at 10:15 UTC deletes expired guest messages and their parent transcripts, with a five-minute grace for in-flight work and a check for an active lease. It processes up to 10,000 transcripts in batches of 250 within a 45-second budget. Older guest transcripts are eligible on the first run. If a backlog remains, later runs continue where it left off. Owner-saved transcripts follow the account’s deletion controls. Content-free request and usage receipts support accounting. Historical profile extraction merged inferred attributes into account records without per-attribute conversation provenance. A usage receipt can identify an extraction run but cannot establish which stored values came from it. This release leaves existing profile values in place.

### Guest capacity

Both endpoints share a guest allowance of 20 new chat requests per network per hour. A completed retry within the window replays the existing answer. The authenticated direct allowance is 20 requests per minute per account. A measured production guest answer cost $0.02094, so 20 similar questions would cost about $0.42. That single observation informs the launch limit. Model choice, question length and additional tool calls can change actual costs. [Production usage measurement](mcp-client-verification.md)

Guest generation also has a service-wide $10 budget per UTC day. Each guest model attempt reserves its conservative maximum before dispatch. A successful priced receipt releases the unused portion. Unpriced or failed attempts keep the full reservation. The initial per-attempt reservations are $1.10 for Claude Haiku 5.5, $0.63 for GPT-6 Luna and $2.46 for Gemini Helium or a legacy Gemini 4 Hydrogen override. From January 12, 2027, the guest budget allows for the [Gemini cache write premium](https://ai.google.dev/gemini-api/docs/generate-content/caching) on all uncached input because usage receipts do not identify writes separately. Analytics estimates use the standard input rate. An unrecognized model or an unavailable budget store prevents new guest generation. Directory lookups and completed replays remain available when the generation budget is exhausted.

Apply the chat-origin and guest-budget migrations before rolling out the new server. Configure the standard Vercel `CRON_SECRET` for the daily cleanup route. Verify the scheduled run completes and check its deleted-row count when retiring the existing backlog.
