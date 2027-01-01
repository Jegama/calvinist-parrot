# Changelog

## 4.16.3 — January 1, 2027

- On touch screens, you can now cancel a tap outside an open list without closing it. [#248](https://github.com/Jegama/calvinist-parrot/pull/248)

## 4.16.2 — December 29, 2026

- The sermon evaluator now uses an HTTP client with security fixes for redirects and streamed responses when communicating with storage services. [#238](https://github.com/Jegama/calvinist-parrot/pull/238)

## 4.16.1 — December 25, 2026

- A muted header separates the site’s tools from browser tabs in both themes and highlights the current tool. The empty chat screen has one outlined New chat button and a Send button. Open conversations keep their titles and a solid New chat button. [#237](https://github.com/Jegama/calvinist-parrot/pull/237)

## 4.16.0 — December 25, 2026

- You can choose, change, or remove your church privately in Profile. Search Church Finder by name, location, or website. If your church is missing, submit its website for a public listing and decide whether to select it. [#236](https://github.com/Jegama/calvinist-parrot/pull/236)

## 4.15.0 — December 24, 2026

- Administrators can see how many new accounts get a Personal Journal reflection within seven days and return on a later day within 30 days. A temporary display check runs through January 2027. Set `ANALYTICS_JOURNAL_DISPLAY_FROM` after verifying production coverage to report those observations. [#235](https://github.com/Jegama/calvinist-parrot/pull/235)
- Reopening Personal Journal during a save or retry now shows the pending entry and picks up its reflection when ready. [#235](https://github.com/Jegama/calvinist-parrot/pull/235)

## 4.14.0 — December 24, 2026

- Compare Gemini Helium and GPT-6.1 Terra on the [AI Model Performance Dashboard](https://www.calvinistparrot.com/llm-evaluation-dashboard). The dashboard opens on the December panel, where Gemini Helium takes Gemini 4 Hydrogen’s place as a judge. You can still select November and earlier panels. [#233](https://github.com/Jegama/calvinist-parrot/pull/233)
- Daily devotionals, conversation titles, Church Finder evaluations, new sermon evaluations and optional Gemini chat now use Gemini Helium by default. Titles use minimal thinking. Claude Haiku 5.5 remains the default for chat and both journals. [#233](https://github.com/Jegama/calvinist-parrot/pull/233)

## 4.13.2 — December 24, 2026

- Birthdays added or edited in Family Space keep the same calendar date across time zones. Heritage Journal uses the same birthday for age groups and birthday reminders. [#232](https://github.com/Jegama/calvinist-parrot/pull/232)

## 4.13.1 — December 24, 2026

- On narrow phones, the Family Space birthdate editor keeps Clear, Save, and Cancel fully visible. Closing the editor returns keyboard focus to the button for the child you selected. [#229](https://github.com/Jegama/calvinist-parrot/pull/229)

## 4.13.0 — December 18, 2026

- Personal Journal shows one summary when you open an entry. Reflections use more varied questions and can offer a Put On step on its own when there is no specific sin or temptation to address. [#221](https://github.com/Jegama/calvinist-parrot/pull/221)
- Both journals distinguish harm suffered from a person’s response. They offer comfort in suffering, address wrongdoing directly and encourage trust in Christ’s forgiveness after repentance. [#221](https://github.com/Jegama/calvinist-parrot/pull/221)
- Parents can review and correct suggested tags in Heritage Journal. New tags count toward monthly patterns once a parent saves them. Existing tags remain included and editable. Admonition entries can now show growth alongside a struggle, such as telling the truth after a lie. [#221](https://github.com/Jegama/calvinist-parrot/pull/221)

## 4.12.3 — December 17, 2026

- Fields and buttons have softer edges in both themes and stronger borders when you request increased contrast. Start Chat sits inside the writing area, and a checkmark identifies the selected child in Heritage Journal. On smaller screens, More opens below the header button, the Sermon Evaluation guide stays readable, and you can scroll through church details with the close button in reach. [#220](https://github.com/Jegama/calvinist-parrot/pull/220)
- Church Finder again shows **Historic Reformed (Confessional)** in place of **Recommended** on listings and in church details when a church has adopted a historic Reformed confession. Other evaluation warnings stay visible. [#220](https://github.com/Jegama/calvinist-parrot/pull/220)

## 4.12.2 — December 16, 2026

- Read labels, links and errors more easily in both themes and see which control has keyboard focus. The Personal Journal now leaves space between your writing and Discard draft, even when the controls wrap. [#219](https://github.com/Jegama/calvinist-parrot/pull/219)

## 4.12.1 — December 16, 2026

- Read API examples and evaluation rules on narrow screens, keep navigation in reach and return to your place in a devotional. Find saved answers from the retired Counsel of Three page, request private beta access from a restricted report and get back to chat from a missing page. [#218](https://github.com/Jegama/calvinist-parrot/pull/218)

## 4.12.0 — December 16, 2026

- Share a church listing and return to the same place in the directory. See active filters, open the add form beside city search and compare service times, addresses and evidence for a church’s beliefs. [#217](https://github.com/Jegama/calvinist-parrot/pull/217)

## 4.11.1 — December 16, 2026

- Church Finder now distinguishes failed searches from empty results and marks older results when a refresh fails. Retry a church check beside the listing without losing your place or your draft. [#216](https://github.com/Jegama/calvinist-parrot/pull/216)

## 4.11.0 — December 16, 2026

- Follow a Church Finder check as it reads the website, reviews beliefs and saves the listing. Return in the same tab to see the result without losing a newer draft. [#215](https://github.com/Jegama/calvinist-parrot/pull/215)
- Apply the Prisma migration `20261216010000_church_submission_progress` before deployment.

## 4.10.0 — December 16, 2026

- Resume an unfinished Church Finder submission after leaving the page. City results and pasted websites now share one check per domain, and a finished check keeps any newer draft intact. [#214](https://github.com/Jegama/calvinist-parrot/pull/214)
- Apply the Prisma migration `20261216000000_church_submission` before deployment.

## 4.9.0 — December 16, 2026

- In Prayer Tracker, reopen a request from Answered stories and use Undo to restore its original answer date. When your partner moves a request out of your filtered list, follow the notice to its new location. [#213](https://github.com/Jegama/calvinist-parrot/pull/213)
- Apply the Prisma migration `20261215000000_prayer_request_reopen` before deployment. Refresh older Prayer Tracker tabs before changing a request’s status.

## 4.8.0 — December 15, 2026

- Join a household with an invitation code or create one in Prayer Tracker. Add a request from a family card and see it in that family’s details as soon as you save. [#212](https://github.com/Jegama/calvinist-parrot/pull/212)

## 4.7.0 — December 15, 2026

- Prayer Tracker now finds a family by a parent’s or child’s name. Open Families to search before adding a card, or Overview to see tonight’s rotation. Archived families keep their category, and you can choose a replacement if it’s gone. [#211](https://github.com/Jegama/calvinist-parrot/pull/211)

## 4.6.1 — December 15, 2026

- Prayer Tracker groups tonight’s families by who is praying and puts skipped families last. Family details now keep Close in reach on phones and separate active requests from answered ones. [#210](https://github.com/Jegama/calvinist-parrot/pull/210)

## 4.6.0 — December 15, 2026

- Keep the conversation in sight when the keyboard opens or the window gets shorter. Expand the editor for a long reply and return to the same spot in the chat. [#209](https://github.com/Jegama/calvinist-parrot/pull/209)

## 4.5.0 — December 15, 2026

- Jump to a Parrot response by its opening words, skip straight to your reply, or return to the passage you were reading. Chat keeps your place when you resize the window or a new answer arrives. [#208](https://github.com/Jegama/calvinist-parrot/pull/208)

## 4.4.3 — December 15, 2026

- In chat and devotionals, tap or focus just the Scripture reference in a line like “Read Psalm 23:4.” If the passage fails to load, choose Try again. Press Escape to return to the verse. [#207](https://github.com/Jegama/calvinist-parrot/pull/207)

## 4.4.2 — December 15, 2026

- Chat history now explains when conversations are loading or unavailable. Retry a failed refresh without losing your search, and keep seeing saved results for the same account. Search chat titles or clear the filter to see all conversations. [#206](https://github.com/Jegama/calvinist-parrot/pull/206)
- The larger History button is easier to tap. Close the drawer or press Escape to return focus to History.

## 4.4.1 — December 15, 2026

- Open Personal Journal entries and Prayer Tracker family cards by keyboard. Closing the details returns focus to the title. Search your journal by title or entry text and keep your search while reading. Recent focus now explains its 30-day window. [#205](https://github.com/Jegama/calvinist-parrot/pull/205)
- Both journals show the 15–2,000 word range, how many words to add or remove, and who can read what you save. Personal entries stay private. Everyone in your household can read saved Heritage logs.

## 4.4.0 — December 15, 2026

- Start a new Heritage Journal plan with a blank page or preview and copy last year’s goals for the same child. Edit the copy before saving. The earlier plan stays unchanged. [#204](https://github.com/Jegama/calvinist-parrot/pull/204)
- Return from the discipleship framework or reload the same tab to find the selected child and plan year. Monthly visions and reviews show the child and month. Both the review and Prayer Focus appear after the first saved log.

## 4.3.4 — December 15, 2026

- Keep each Personal Journal reflection and prayer suggestion with the entry that inspired it. If another reflection finishes while you’re reading, choose View entry to open it. Only saved suggestions can be added to the household. [#203](https://github.com/Jegama/calvinist-parrot/pull/203)

## 4.3.3 — December 15, 2026

- See when sign-out is in progress and retry if the account is still signed in or the connection drops. The app checks an interrupted sign-out before clearing drafts on this device. [#202](https://github.com/Jegama/calvinist-parrot/pull/202)
- Keep a denomination choice ready to retry if saving fails. Profile now shows the last confirmed choice and announces when the change is saved.

## 4.3.2 — December 15, 2026

- Resume unfinished Personal Journal entries, Heritage logs, annual plans and monthly visions after closing an editor or reloading the same tab. Drafts stay private on the device until you save and are cleared on sign-out. [#201](https://github.com/Jegama/calvinist-parrot/pull/201)
- Keep newer household changes when recovering a plan or vision. If a reflection fails, retry it without creating another entry.
- Before merging, apply `20261214000000_journal_reflection_lease` through the GitHub `Deploy Prisma Migrations` workflow, first in Preview and then in the protected Production environment. The new table prevents simultaneous reflection retries from duplicating work.

## 4.3.1 — December 14, 2026

- Recover an unsent question after reloading the tab. If the connection drops, chat checks whether your question was saved before offering to resend it or retry just the reply. [#200](https://github.com/Jegama/calvinist-parrot/pull/200)

## 4.3.0 — December 13, 2026

- Pray together from separate devices with one shared set of assignments and a receipt. Repeated taps count once when recording a session or marking a request answered. [#178](https://github.com/Jegama/calvinist-parrot/pull/178)
- Confirm permanent deletions, keep a partner’s changes when updating family cards, and preserve prayer dates when editing other details.
- See what your household will receive before sharing a personal journal suggestion. Repeated taps and retries reuse the saved request.
- Apply the Prisma migrations `20261213000000_shared_prayer_sessions` and `20261213001000_journal_prayer_suggestions` before deploying the app.

## 4.2.0 — December 11, 2026

- Signed-in owners can share a read-only conversation for 30 days, replace its link, or revoke it. Recipients can continue a separate copy in their own account. Shared pages keep transcripts out of search results and link previews. [#167](https://github.com/Jegama/calvinist-parrot/pull/167)
- Apply the Prisma migration `20261211000000_conversation_sharing` before deployment.

## 4.1.1 — December 11, 2026

- Open multi-verse citations in a scrollable passage reader that fits narrow and unfolded screens and keeps the reference visible while reading. [#166](https://github.com/Jegama/calvinist-parrot/pull/166)

## 4.1.0 — December 9, 2026

- Signed-in MCP clients can check a missing Parrot answer using the original request ID. Checking returns the saved result without generating another answer. Parrot can now deliver the answer while it finishes naming the conversation. [#164](https://github.com/Jegama/calvinist-parrot/pull/164)

## 4.0.0 — December 7, 2026

- Building or hosting the website now requires Node.js 26 LTS. Use Node.js 26 locally and on your deployment platform before upgrading. The website’s TypeScript definitions and CI use the same Node major. [#162](https://github.com/Jegama/calvinist-parrot/pull/162)

## 3.0.1 — December 3, 2026

- Dialogs stay horizontally centered as they open and close. This restores the subtle motion used before the Tailwind 4 upgrade. [#146](https://github.com/Jegama/calvinist-parrot/pull/146)
- Annual-plan editor headings regain their original spacing above the fields in all four sections. [#147](https://github.com/Jegama/calvinist-parrot/pull/147)

## 3.0.0 — November 29, 2026

- **Before deploying 3.0.0**, run the Deploy Prisma Migrations workflow against the target database. Apply `20261129000000_mcp_chat_origin` followed by `20261129000200_mcp_guest_budget`. Set `CRON_SECRET` in the target Vercel environment so the scheduled guest transcript cleanup can authenticate.
- Saved MCP conversations are read-only on the Parrot website. Owners can read or delete them there and continue them in an authorized MCP client using the original conversation reference. Ordinary website chats still support follow-ups.
- Claude users can connect to the guest-only server at `/api/mcp/claude` for cited answers and church searches. Direct integrations keep `/api/mcp`. MCP excludes account profile recall and extraction. Guest retries are available for 24 hours, and scheduled cleanup covers older anonymous transcripts. [#144](https://github.com/Jegama/calvinist-parrot/pull/144)

## 2.7.1 — November 27, 2026

- Parrot accepts ChatGPT’s default OAuth scope request and omits email access when approving the connection. [#132](https://github.com/Jegama/calvinist-parrot/pull/132)

## 2.7.0 — November 27, 2026

- Connect to Parrot from the Labs or More menu for ChatGPT, Codex and Claude setup, chat persistence and permissions. A runnable Node.js example compares evaluated churches across cities using the public API. [#130](https://github.com/Jegama/calvinist-parrot/pull/130)

## 2.6.1 — November 27, 2026

- Prayer Tracker now checks a household revision to pick up shared changes with fewer database reads. Moving a prayer request keeps the original if the destination is unavailable. [#129](https://github.com/Jegama/calvinist-parrot/pull/129)

## 2.6.0 — November 26, 2026

- Profile now shows email verification status and lets people change their email or password. Unverified accounts receive a verification link automatically on signup or sign-in and can request another in Profile. People who signed up with Google can set their first password. Verification and recovery links take users back to the environment that sent the email. [#127](https://github.com/Jegama/calvinist-parrot/pull/127)
- Google sign-in fills missing profile names when available, and Profile displays the account photo. Prayer Tracker uses each linked adult’s saved first name, including on past prayers. Signed-in users without a first name get a one-time invitation to add it.

## 2.5.0 — November 26, 2026

- MCP clients can browse evaluated churches and read saved evaluations at `/api/mcp`. Guests can ask questions and receive cited answers. Connecting a Parrot account also enables saved conversations and follow-ups. [#125](https://github.com/Jegama/calvinist-parrot/pull/125)

## 2.4.0 — November 25, 2026

- **Account usernames.** New password accounts choose a username and enter first and last names. Existing members can keep signing in by email or Google, then claim or change their username and names from Profile. [#126](https://github.com/Jegama/calvinist-parrot/pull/126)

## 2.3.0 — November 25, 2026

- **Feature engagement.** Analytics administrators can see how often a chat reaches a follow-up, a devotional holds a reader’s attention, or a generated report is opened. The feature table includes matched website steps, coverage dates, and separate API and MCP outcomes. [#124](https://github.com/Jegama/calvinist-parrot/pull/124)

## 2.2.0 — November 25, 2026

- **Evaluation costs.** Admin analytics shows Church Finder and Sermon Evaluator costs by entry channel, including billed retries, external-service fees and coverage for completed evaluations. The dashboard’s time picker now goes from one year to All time. [#123](https://github.com/Jegama/calvinist-parrot/pull/123)

## 2.1.0 — November 25, 2026

- **Chat costs and dashboard history.** Admins can see estimated chat spend per completed turn by channel, inspect retry and stage costs, and view all-time totals and cumulative growth. Dashboard reports refresh at Chicago midnight or on demand. [#122](https://github.com/Jegama/calvinist-parrot/pull/122)

Previously shipped in [#121](https://github.com/Jegama/calvinist-parrot/pull/121)

- **Admin analytics.** Accounts with the `analyticsadmin` label can open the dashboard from their profile to track chat and account growth on daily line charts and view guest activity, activation, feature usage, and estimated AI spend over periods from seven days to two years.
- **Form visibility.** Light-mode fields have clearer outlines and keyboard focus. Prayer Tracker’s family directory has a larger mobile search field with a search icon.

## 2.0.0 — November 24, 2026

### Breaking change for Q&A integrations

- Counsel of Three retired on October 31, 2026. `/api/v1/qa`, `/api/parrot-qa`, and `/api/elaborate` now return HTTP 410 Gone. To ask a new question, create a conversation with `POST /api/v1/chats`, then send the question to `POST /api/v1/chats/{chatId}/messages` using the same session or guest cookie. Previously saved answers remain in question history. The separate `/api/parrot-chat` adapter is still available and deprecated. [Chat migration guide](https://www.calvinistparrot.com/documentation-parrot-chat) · [#84](https://github.com/Jegama/calvinist-parrot/pull/84)

### Features and changes

- **Church Finder.** Evaluations can use quotations in the original language of a church website. The results distinguish what a congregation states directly, what it affirms by publicly adopting a confession, and what can be established about its current affiliations. Time limits on website retrieval give submitters a clear failure when a site cannot be evaluated. [#81](https://github.com/Jegama/calvinist-parrot/pull/81) · [#84](https://github.com/Jegama/calvinist-parrot/pull/84)
- **Sermon evaluation.** Invited users can privately upload a recording, follow its evaluation, read rubric-based feedback, compare trends across sermons, and download reports. [#82](https://github.com/Jegama/calvinist-parrot/pull/82)
- **Chat and model evaluations.** Claude Haiku 5.5 became the default chat model. Operators switching an existing deployment need an Anthropic API key and `PARROT_AGENT_PROVIDER=anthropic`. The public evaluation dashboard shows which models all three judges reviewed in the provisional November edition and preserves earlier scores. Gemini 4 Hydrogen became the default for Church Finder and sermon analysis. [Chat model configuration](./docs/technical/Local%20Development.md#chat-model-configuration) · [#84](https://github.com/Jegama/calvinist-parrot/pull/84) · [#93](https://github.com/Jegama/calvinist-parrot/pull/93)
- **Personal and Heritage Journals.** People can retry an incomplete reflection and keep the stages that succeeded. Both journals now use Claude Haiku 5.5, and the privacy policy explains which journal text and parent-entered information is sent to Anthropic. [#83](https://github.com/Jegama/calvinist-parrot/pull/83) · [#101](https://github.com/Jegama/calvinist-parrot/pull/101)
- **Prayer Tracker.** Rotations give priority to families with no recorded prayer, then those who have waited longest, and minimize repeat assignments within each member's capacity. Families are searchable when creating or editing a request and in the family directory. A request keeps its family link if that family is archived. [#92](https://github.com/Jegama/calvinist-parrot/pull/92) · [#95](https://github.com/Jegama/calvinist-parrot/pull/95)

### Fixes and security

- Chat typing and streaming require less redrawing. A smaller header and composer leave more of the conversation visible on phones and in split-screen windows. [#85](https://github.com/Jegama/calvinist-parrot/pull/85) · [#86](https://github.com/Jegama/calvinist-parrot/pull/86)
- Idle sermon workers poll less often. Reports can finish on a read-only worker, and a retry can reuse the extraction and scores already saved. [#85](https://github.com/Jegama/calvinist-parrot/pull/85) · [#90](https://github.com/Jegama/calvinist-parrot/pull/90)
- Updated web and sermon-worker dependencies to address known security advisories and added recurring dependency audits. [Audit record](./docs/technical/2026-11-23-dependency-audit.md) · [#109](https://github.com/Jegama/calvinist-parrot/pull/109)

### Maintenance

- Ten Dependabot PRs updated the web and sermon-worker dependencies, including Appwrite clients, UI components, and Python libraries. [Dependency PRs #110–119](https://github.com/Jegama/calvinist-parrot/pulls?q=is%3Apr+is%3Amerged+author%3Aapp%2Fdependabot+merged%3A2026-11-24)

## 1.0.0 — July 26, 2026

- Integrators gained a documented API for creating chats, reading transcripts, streaming messages, and stopping a request. Chat clients retain the session or guest cookie between requests. This version also introduced `/api/v1/qa` and marked the older chat and Q&A routes deprecated. See the retirement notice above for the subsequent Q&A change. [Interactive API reference](https://www.calvinistparrot.com/api/v1/docs) · [#79](https://github.com/Jegama/calvinist-parrot/pull/79)

## 0.9.0 — July 25, 2026

- Chat gained the ability to edit an earlier message into a new conversation while preserving the original, and to copy an answer formatted for Word, as Markdown, or as plain text. Sources and tool activity stay with the answer they produced. The updated chat resolves identity from cookies, so external callers relying on a supplied user ID need to retain a separate session per user. [#77](https://github.com/Jegama/calvinist-parrot/pull/77) · [#79](https://github.com/Jegama/calvinist-parrot/pull/79)
- On July 26, before the 1.0.0 merge, Church Finder began requiring source quotations for doctrinal claims and stronger evidence for a Recommended rating. Unsupported claims are marked unknown. [#78](https://github.com/Jegama/calvinist-parrot/pull/78)

## 0.8.0 — May 24, 2026

- The public model dashboard added May results and comparisons by category. Chat began checking book titles and authors against search results before recommending them. [#67](https://github.com/Jegama/calvinist-parrot/pull/67)
- Later that day, Prayer Tracker began refreshing shared prayer data when another household member made a change. In July the model dashboard added judge agreement, calibration, and uncertainty alongside scores. [#68](https://github.com/Jegama/calvinist-parrot/pull/68) · [#73](https://github.com/Jegama/calvinist-parrot/pull/73)

## 0.7.0 — May 2, 2026

- Sign-in moved to server-managed sessions. Guests could carry conversations into their account when signing in, and signing out cleared private data cached in the browser. [#66](https://github.com/Jegama/calvinist-parrot/pull/66)

## 0.6.1 — February 3, 2026

- Kids Discipleship introduced annual plans, monthly reviews, and Heritage Journal entries to help parents follow up on prayer and discipleship over time. Recent Focus brought recurring themes from Personal Journal entries together. [#59](https://github.com/Jegama/calvinist-parrot/pull/59)
- Later in February, chat started showing progress sooner, incomplete journal analyses retained partial results, and the public model dashboard gained a second evaluation framework and new model comparisons. [#60](https://github.com/Jegama/calvinist-parrot/pull/60) · [#61](https://github.com/Jegama/calvinist-parrot/pull/61) · [#62](https://github.com/Jegama/calvinist-parrot/pull/62)
- In March, chat gained Bible cross-references, additional Study Bible tools when configured, and improved verse parsing. A notice explains the default Reformed Baptist perspective and how to choose another denomination. [#63](https://github.com/Jegama/calvinist-parrot/pull/63) · [#64](https://github.com/Jegama/calvinist-parrot/pull/64)

## 0.6.0 — January 23, 2026

- Personal Journal introduced Scripture-grounded reflections, follow-up conversations, and suggested prayer requests. Household profiles gained support for birthdays. The following day, mobile users gained home-screen shortcuts to Journal, Devotional, Prayer Tracker, and Church Finder. [#57](https://github.com/Jegama/calvinist-parrot/pull/57) · [#58](https://github.com/Jegama/calvinist-parrot/pull/58)

## 0.5.2 — December 8, 2025

- Added home-screen installation support for iOS and Android and let households set how many families each member prays for in a rotation. [#54](https://github.com/Jegama/calvinist-parrot/pull/54)
- On December 19, Church Finder improved retrieval of belief statements from difficult-to-crawl sites and refined its handling of Baptist statements of faith. Administrators gained a way to remove a church listing. [#55](https://github.com/Jegama/calvinist-parrot/pull/55) · [#56](https://github.com/Jegama/calvinist-parrot/pull/56)

## 0.5.1 — December 5, 2025

- The first public model evaluation dashboard made it possible to compare theological responses across models. Chat regained access to historical Christian writings through the Christian Classics Ethereal Library and began showing more detail about the tools used for an answer. [#52](https://github.com/Jegama/calvinist-parrot/pull/52)
- Prayer Tracker made it easier to manage families and requests, and the app received a Next.js security update. [#52](https://github.com/Jegama/calvinist-parrot/pull/52)

## Earlier public announcements

- **November 12, 2025 · v0.5.** Chat gained long-term memory, a denomination selector in the interface, and the ability to delete chats. The announcement also pointed readers to the doctrinal statement and API documentation. [#51](https://github.com/Jegama/calvinist-parrot/pull/51)
- **October 31, 2025 · Church Finder.** The Reformation Day announcement invited people to find or submit a church and see how its website described its beliefs. The directory distinguished limited published information from an explicit doctrinal denial. The initial directory merged on October 29 with package version `0.4`. [#48](https://github.com/Jegama/calvinist-parrot/pull/48) · [#50](https://github.com/Jegama/calvinist-parrot/pull/50)

## Earlier package versions

| Version | First recorded on `master` | Milestone |
| --- | --- | --- |
| 0.3.1 | October 23, 2025 | Improved chat and profile caching and kept household profiles in sync when a prayer request was marked answered. [#47](https://github.com/Jegama/calvinist-parrot/pull/47) |
| 0.3.0 | October 12, 2025 | Introduced the household Prayer Tracker, including family prayer rotation and invitations. [#42](https://github.com/Jegama/calvinist-parrot/pull/42) |
| 0.2.0 | October 3, 2025 | Chat moved to GPT-5 and improved how it handled the first question in a conversation. [#39](https://github.com/Jegama/calvinist-parrot/pull/39) |
| 0.1.0 | November 22, 2024 | First version recorded in the application manifest. [Initial package](https://github.com/Jegama/calvinist-parrot/blob/ff0c2dd/package.json) |

## Historical sources

The backfill covers 45 PRs closed from November 24, 2025 through November 24, 2026. Of those, 44 merged into `master`. The header-layout proposal closed without merging. The earlier public announcements come from the maintainer's Facebook posts. [Closed PRs in the review window](https://github.com/Jegama/calvinist-parrot/pulls?q=is%3Apr+is%3Aclosed+closed%3A2025-11-24..2026-11-24) · [#53](https://github.com/Jegama/calvinist-parrot/pull/53)

Package dates through 1.0.0 mark the first commit carrying that version on `master`, in U.S. Central time. The two public announcements carry their original dates. Later changes under the same number are identified separately. Version 2.0.0 groups the 23 PRs merged after 1.0.0 through November 24, 2026. [Package history](https://github.com/Jegama/calvinist-parrot/commits/master/package.json)

Contributor work in the review included local Postgres and CI setup, Codex environment setup, and a PR review skill. [#70](https://github.com/Jegama/calvinist-parrot/pull/70) · [#71](https://github.com/Jegama/calvinist-parrot/pull/71) · [#91](https://github.com/Jegama/calvinist-parrot/pull/91)
