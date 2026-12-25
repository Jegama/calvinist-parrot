# Haiku and Helium chat costs on December 24, 2026

The December panel gave Gemini Helium 4.143 and Claude Haiku 5.5 3.983 out of 5 for Final Overall. Both models judged their own answers alongside the other two judges. GPT-6 Luna, the only judge independent of both providers, gave Helium 4.14 and Haiku 4.05. These scores come from the [500-question benchmark](../../content/data/api_evals_master.csv).

In a separate live cost check, Helium cost an estimated **18.4 times as much** as Haiku for three matched replies. This small sample supports keeping Haiku as the main chat default. Longer conversations, cache hits, tool calls and changes to thinking effort could shift the ratio.

| Question | Model | Input tokens | Output tokens | Thinking included in output | Estimated USD |
| --- | --- | ---: | ---: | ---: | ---: |
| Patience | Haiku 5.5 | 10,075 | 617 | 498 | 0.0013160 |
| Patience | Helium | 6,005 | 689 | 613 | 0.0141750 |
| Apology | Haiku 5.5 | 10,109 | 1,034 | 789 | 0.0015279 |
| Apology | Helium | 6,031 | 2,914 | 2,763 | 0.0309015 |
| Prayer | Haiku 5.5 | 10,097 | 1,965 | 1,601 | 0.0019922 |
| Prayer | Helium | 6,022 | 4,648 | 4,397 | 0.0438930 |

## Method

Each call used a fresh conversation with `buildParrotSystemPrompt({})` and one synthetic question. The streaming chat model used the MCP guest configuration with the local Bible commentary and cross-reference tools available. Haiku used adaptive thinking and Helium used its default thinking level. Neither model called a tool. All six responses returned usage counters and no cache reads were reported. The estimates cover the answer only and exclude title generation and memory extraction.

1. What does it mean to show patience? In two sentences, include one Scripture reference.
2. I hurt a friend's feelings and I'm embarrassed. Could you give me a short Christian perspective on how to apologize and one example of what I could say? Keep it under 120 words.
3. A friend says that believing in God's sovereignty makes prayer pointless. How would you respond graciously? Please explain in 150 to 200 words.

Parrot's pricing view used [Haiku rates](https://platform.claude.com/docs/en/models/haiku-5-5/overview) of $0.10 per million input tokens and $0.50 per million output tokens for prompts up to 100,000 tokens. [Helium rates](https://ai.google.dev/gemini-api/docs/pricing) were $1.50 and $7.50 respectively. Applying these rates to each model's own token counts gives totals of $0.0048361 for Haiku and $0.0889695 for Helium.
