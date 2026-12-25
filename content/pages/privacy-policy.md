# Privacy Policy

**Effective Date:** April 6, 2026  
**Last Updated:** December 25, 2026

Calvinist Parrot ("we," "us," or "our") is a ministry project of [Calvinist Parrot Ministries](https://www.calvinistparrotministries.org/). We are committed to protecting your privacy and handling your data with transparency and care. This Privacy Policy explains what information we collect, how we use it, and what choices you have.

---

## 1. Information We Collect

### Account Information

Password registration asks for the following information.

- **Username**, which you can use to sign in
- **First and last names**, which form your initial display name
- **Email address**
- **Password**, which our server sends to Appwrite to create your account or verify a sign-in. Appwrite manages password storage.

You can change your username and names in Profile. If you sign in with Google, we receive your name and email from your Google account. We do not receive or store your Google password.

You can optionally select a church in Profile. We store a link to its Church Finder listing. Only your account can see this choice, and you can change or remove it at any time. The choice does not affect evaluations, rankings, or endorsements. If you submit a missing church’s website, we evaluate it for the public directory. The listing does not identify you.

### Content You Create

When you use our features, we store the content you provide:

- **Chat conversations:** Your questions and the AI-generated responses
- **Journal entries:** Personal and discipleship journal text, along with AI-generated pastoral reflections and prayer suggestions
- **Prayer requests:** Personal and family prayer request text, prayer history, and rotation schedules
- **Kids discipleship:** Annual plans, monthly visions, and discipleship observations for children in your household
- **Family member information:** Names, relationships, and birth dates of household members you add to the prayer tracker

### When You Share a Conversation

Conversations are private by default. If you sign in and create a share link, anyone who receives the complete link can open a read-only snapshot of your questions and Parrot’s replies. Check the text for names, journal entries, or other details you would prefer to keep private. The snapshot excludes your account information, stored memories, tool records, and later messages.

We do not list shared conversations or submit them to search engines. The shared page instructs search engines to exclude it. Opening the page or generating a link preview returns a generic page. Reading the transcript requires the secret in the full link and a separate action.

Links expire after 30 days. You can revoke a link, replace it with a fresh snapshot, or delete the original conversation to disable access. Recipients can forward the link, download or save the text, or continue an independent copy in their own account. Revoking your link leaves those copies in their recipients’ hands.

### When You Connect a Chat App to Parrot

When you use a Parrot tool from ChatGPT, Codex, Claude, or another MCP client, the client sends the tool arguments to Parrot. For a question, these include the question text, a request identifier, and any denomination or conversation reference supplied. For a directory search, the client can send location, denomination, evaluation filters, and the identifier of a church you select. The client receives the answer and citations or the saved directory results. Its provider may retain this material in your conversation according to its own settings and privacy policy. [OpenAI privacy policy](https://openai.com/policies/privacy-policy/) · [Anthropic privacy policy](https://www.anthropic.com/legal/privacy)

Guest questions have a 24-hour retry window. Each question is independent, including follow-ups from Claude. The Claude directory connector only offers guest access. When you grant a direct client `chat.write` and it uses your account, Parrot saves each question and reply to your history and returns a reference for follow-ups in that client. You can read and delete these transcripts on the Parrot website. We exclude MCP conversations from account memory extraction and omit inferred account profiles and memories when answering them. Parrot validates the client's access token with Appwrite. The tools provide no access to journals, prayer requests, or a list of your conversations.

We use a digest of the account or connecting network address to enforce request limits. We count a successful saved church retrieval as client activity. This read uses the existing evaluation. Chat uses the model and research services described in Section 3.

### Automatically Collected Information

- **Cookies:** We use essential cookies for authentication (session token), anonymous guest identity, and OAuth flow state. We do not use advertising or third-party tracking cookies. See Section 5 for details.
- **Performance data:** We use Vercel Analytics and Speed Insights to collect anonymized page views, Core Web Vitals, and general performance metrics. This data is not tied to your identity.
- **AI usage records:** For chat replies and related work (conversation titles, memory extraction, and retrieval embeddings), journal reflections, and daily devotionals, we record the feature, generation step, operation and attempt identifiers, time, environment, provider, model, outcome, and available token counts to measure reliability and cost. These records exclude prompts, generated text, and family details.
- **Feature activity.** We record when a conversation starts, a message is sent or answered, a journal entry is saved, or a sermon is submitted. Chat events record the entry channel and whether the actor was a guest, an account, or an integration. Signed-in activity includes an account identifier so we can count distinct active accounts and measure how soon new accounts use these features. Authorized administrators see aggregate counts.
- **Feature engagement.** We measure whether website visitors see a chat reply, act on a journal reflection, confirm a prayer rotation, mark a request answered, view a church detail, or open a sermon report. We estimate engaged devotional reading after 30 seconds in a visible tab. These step records contain the feature, action, time, channel and an opaque identifier for the view or operation. They exclude content and family details. We do not match guest activity across devices.
- **Personal Journal pilot.** We compare signup times with completed reflections to count how many new accounts receive a first reflection and return on a later day. Through January 2027, we also check whether the first completed reflection appears on screen during the original visit or on return. This check uses the entry identifier, time and visit type. It excludes journal text and cannot tell us whether you read the reflection. Administrators see aggregate results.
- **User agent:** Your browser's user-agent string is forwarded to our authentication provider for session security purposes.

### AI Memory

Our website chat learns your theological interests, preferred topics, and general spiritual context across conversations to provide more personalized pastoral responses. This memory is:

- Tied to your user account and never shared with other users
- Extracted automatically from your conversations using AI
- Stored in our database alongside your profile

---

## 2. How We Use Your Information

We use your information solely to provide and improve the Calvinist Parrot service:

- **Deliver our features:** Power chat conversations, journal reflections, prayer tracking, kids discipleship planning, and church discovery
- **Personalize responses:** Tailor AI responses based on your denomination preference, theological interests, and conversation history
- **Generate AI content:** Process your questions, journal entries, and discipleship logs through AI models to provide pastoral reflections, prayer suggestions, and theological guidance
- **Maintain your account:** Authenticate your sessions, manage password resets, and sync data across devices
- **Improve the service:** Analyze anonymized performance metrics to improve speed and reliability

We **never** use your data for advertising, sell your data to third parties, or train AI models with your personal content.

---

## 3. Third-Party Services

We use the following third-party services to operate Calvinist Parrot. Your data is shared with them only as necessary to provide the service:

| Service | Data Shared | Purpose |
|---------|-------------|---------|
| **Appwrite** (Authentication) | Name, email, session tokens | User authentication and account management |
| **Anthropic (Claude)** | Chat messages, conversation history, account or guest identifier, denomination and relevant tool results. Website chat can also include a pastoral profile and relevant AI memories. Personal Journal entry text, recent entry summaries and recurring themes. For Heritage Journal, parents’ observations, the child’s name and age, the entry category, any gospel connection the parent describes, and relevant character and competency goals. | Default chat provider for personalized theological responses. Generates journal reflections, biblical guidance, tags, prayer suggestions, and discipleship plan suggestions. |
| **OpenAI** | Chat messages and conversation context, including journal content you choose to continue in chat | AI-powered theological responses and memory extraction |
| **Google Gemini** | Chat messages, including journal text you choose to continue in chat, church website content, and public news excerpts for the daily devotional | AI-powered theological responses, conversation titles, church doctrinal evaluations, and daily devotional generation |
| **Tavily** | Search queries, church website URLs | Web search for supplemental theological articles, church website analysis, and daily devotional generation |
| **Vercel** | Anonymized performance metrics | Hosting, analytics, and speed monitoring |
| **Neon** (PostgreSQL) | All stored data | Database hosting |
| **Geoapify** | Church addresses | Geocoding church locations for the church finder map |
| **AO Lab Bible API** | Bible verse references | Retrieving Scripture text and commentaries (no personal data sent) |

Each of these services has its own privacy policy governing how it handles data. Content sent to AI providers (Anthropic, OpenAI, or Google Gemini) is processed under the applicable API terms and data policies.

Anthropic processes API content under its [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) and [Data Processing Addendum](https://www.anthropic.com/legal/data-processing-addendum). Its [commercial data policy](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) states that API inputs and outputs are not used for model training by default; content explicitly submitted as feedback or otherwise opted into training may be used. Anthropic's [retention policy](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data) describes standard API deletion within 30 days, with exceptions including agreed retention arrangements, services with longer retention, safety and usage-policy enforcement, and legal requirements.

---

## 4. Data Retention

- **Account data:** Retained as long as your account is active.
- **Chat history, journal entries, prayer requests, and discipleship data:** Retained as long as your account exists. You can delete individual conversations from the chat sidebar.
- **AI memory:** Retained alongside your profile and updated as you have new website conversations.
- **Guest data:** The website's guest cookie expires after one year. Guest MCP questions use separate request identifiers. A completed answer can be replayed within 24 hours of the original request. A daily cleanup removes expired guest transcripts, including older transcripts. A record that expires after a cleanup is normally removed on the following day. To ask about deletion, use the contact below.
- **Performance analytics:** Retained according to Vercel's data retention policies.
- **Feature activity records.** Deleting an individual conversation or journal entry leaves a record of the activity for usage reporting. These records contain identifiers, event types, and times. You can request deletion of data associated with your account as described below.

If you wish to delete your account and all associated data, please contact us at [contact@calvinistparrotministries.org](mailto:contact@calvinistparrotministries.org).

Disconnecting a client or revoking its authorization leaves saved account transcripts in your Parrot history. Use the chat sidebar to delete a saved account conversation, contact us about other Parrot data, and manage the client provider's copy in that client.

---

## 5. Cookies

We use a minimal set of cookies, all essential for the service to function:

| Cookie | Purpose | Duration | Type |
|--------|---------|----------|------|
| Session cookie | Authenticates your logged-in session | Session-based | Essential |
| Guest ID | Identifies anonymous users for chat continuity | 1 year | Essential |
| Auth intent | Tracks OAuth login/signup flow state | 10 minutes | Essential |

We do not use cookies for advertising, tracking across websites, or any non-essential purpose.

---

## 6. Data Security

We take reasonable measures to protect your information:

- Passwords are hashed and managed by Appwrite; we never have access to plain-text passwords
- Session cookies are HTTP-only and secure (in production), preventing client-side script access
- API routes require server-side authentication before accessing any user data
- Database connections use SSL encryption
- Rate limiting is applied to sensitive endpoints such as password recovery

---

## 7. Children's Privacy

Calvinist Parrot is not directed at children under 13. We do not knowingly collect personal information from children under 13. The Kids Discipleship feature is designed for **parents** to track their children's spiritual growth; parents enter information about their children as part of their own account.

If you believe a child under 13 has provided us personal information directly, please contact us so we can delete it.

---

## 8. Your Rights

Depending on your location, you may have the right to:

- **Access** the personal data we hold about you
- **Correct** inaccurate information in your profile
- **Delete** your account and associated data
- **Export** your data in a portable format

To exercise any of these rights, contact us at [contact@calvinistparrotministries.org](mailto:contact@calvinistparrotministries.org).

---

## 9. Open Source

Calvinist Parrot is open source. You can review our code, including how we handle your data, at our [GitHub repository](https://github.com/Jegama/calvinist-parrot).

---

## 10. Changes to This Policy

We may update this Privacy Policy from time to time. We will note the "Last Updated" date at the top. Continued use of the service after changes constitutes acceptance of the revised policy.

---

## 11. Contact Us

If you have questions about this Privacy Policy or our data practices, please reach out:

**Calvinist Parrot Ministries**  
Email: [contact@calvinistparrotministries.org](mailto:contact@calvinistparrotministries.org)  
Website: [calvinistparrotministries.org](https://www.calvinistparrotministries.org/)
