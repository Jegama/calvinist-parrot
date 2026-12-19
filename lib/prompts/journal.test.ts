import { describe, expect, it } from "vitest";
import { fromJSONSchema } from "zod";
import { JOURNAL_CALL1B_SCHEMA } from "@/lib/schemas/journal";
import { journalResponses } from "@/tests/fixtures/journal-responses";
import {
  buildCall1SystemPrompt,
  buildCall1bUserMessage,
  formatCall1ForChat,
  JOURNAL_CALL2_SYSTEM_PROMPT,
} from "./journal";

describe("Personal Journal counseling", () => {
  it.each(["b", "c"] as const)("applies the same pastoral distinctions to stage 1%s", stage => {
    const prompt = buildCall1SystemPrompt(stage);
    expect(prompt).toContain("1 Thessalonians 5:14");
    expect(prompt).toContain("Clarity about sin");
    expect(prompt).toContain("Humility about motives");
    expect(prompt).toContain("Compassion toward suffering");
    expect(prompt).toContain("Confidence in the transforming grace of Christ");
    expect(prompt).toContain("Summaries and recent themes give context only");
  });

  it("invites self-examination without prescribing an opening or presuming a motive", () => {
    const prompt = buildCall1SystemPrompt("b");
    const user = buildCall1bUserMessage({
      entryText: "I stayed late to help a coworker.",
      situationSummary: "You helped a coworker after hours.",
      recentContext: { summaries: ["You started a new job."], recurringThemes: ["Approval"] },
    });
    const fields = JOURNAL_CALL1B_SCHEMA.schema.properties;
    expect([prompt, user, fields.heartReflection.description].join(" ")).not.toMatch(/it might be worth considering/i);
    expect(prompt).toContain("open-ended question");
    expect(prompt).toContain("Vary the openings");
    expect(prompt).toContain("Never turn a possible motive into a command to repent");
    expect(user).toContain("Recent themes: Approval");
    expect(fields.heartReflection).toMatchObject({ minItems: 2, maxItems: 3 });
    expect(fields.putOffPutOn).toMatchObject({ minItems: 1, maxItems: 3 });
  });

  it("distinguishes repentance, specific temptations and positive instruction", () => {
    const prompt = buildCall1SystemPrompt("b");
    expect(prompt).toContain("name it plainly and lovingly");
    expect(prompt).toContain("Use direct imperatives");
    expect(prompt).toContain("Guard against the temptation");
    expect(prompt).toContain("set putOff to JSON null");
    expect(prompt).not.toContain("give exactly one precaution");
    expect(prompt).toContain("without implying guilt");
  });

  it("applies the four responses to both guidance stages and prayer suggestions", () => {
    for (const prompt of [buildCall1SystemPrompt("b"), buildCall1SystemPrompt("c"), JOURNAL_CALL2_SYSTEM_PROMPT]) {
      for (const bucket of ["Authentic Suffering", "Humble Analysis", "Joyful Remembrance", "Honest Self-Confrontation"]) {
        expect(prompt).toContain(bucket);
      }
      expect(prompt).toContain("Romans 12:19-21");
      expect(prompt).toContain("Never demand another apology");
      expect(prompt).toContain("Never urge unsafe contact");
    }
  });

  it("accepts a standalone Put On, requires a positive step and keeps chat free of placeholders", () => {
    const definition: Record<string, unknown> = JOURNAL_CALL1B_SCHEMA.schema;
    const schema = fromJSONSchema(definition);
    const putOn = "Thank God for his mercy.";
    const standalone = { ...journalResponses.heartReflection, putOffPutOn: [{ putOff: null, putOn }] };
    expect(schema.safeParse(standalone).success).toBe(true);
    expect(schema.safeParse(journalResponses.heartReflection).success).toBe(true);
    expect(schema.safeParse({ ...standalone, putOffPutOn: [{ putOff: null }] }).success).toBe(false);
    const message = formatCall1ForChat({ ...journalResponses.title, ...standalone, ...journalResponses.scripture });
    expect(message).toContain(`### Put On\n- ${putOn}`);
    expect(message).not.toMatch(/put off|null|undefined/i);
  });

  it("keeps conjecture out of summaries, tags and prayer suggestions", () => {
    expect(buildCall1SystemPrompt("a")).toContain("Preserve uncertainty and intent");
    expect(JOURNAL_CALL2_SYSTEM_PROMPT).toContain("Do not infer heartIssue or rulingDesire");
    expect(JOURNAL_CALL2_SYSTEM_PROMPT).toContain("Never assume an unstated motive");
    expect(JOURNAL_CALL2_SYSTEM_PROMPT).toContain("Fear for one's safety after harm is insufficient for a heartIssue tag");
    expect(JOURNAL_CALL2_SYSTEM_PROMPT).toContain("Exclude remedies from tags");
    expect(JOURNAL_CALL2_SYSTEM_PROMPT).toContain("Affirm any steps already taken to report harm");
  });

  it("allows teaching Romans 12 in prayer suggestions without presuming retaliation", () => {
    const prayers = JOURNAL_CALL2_SYSTEM_PROMPT.split("Prayer requests (STRICT):")[1];
    expect(prayers).toContain("Romans 12:19-21");
    expect(prayers).toContain("Even when the writer's response is unknown");
    expect(prayers).toContain("leave vengeance to God and overcome evil with good where safe");
    expect(prayers).toContain("Asking about forgiveness or vengeance does not establish a desire for revenge");
    expect(prayers).toContain("only when the writer describes that desire or action");
    expect(prayers).not.toContain("omit even a warning");
  });

  it("prioritizes immediate safety across all four stages", () => {
    for (const prompt of [
      buildCall1SystemPrompt("a"), buildCall1SystemPrompt("b"), buildCall1SystemPrompt("c"), JOURNAL_CALL2_SYSTEM_PROMPT,
    ]) {
      expect(prompt).toContain("contact local emergency services now");
      expect(prompt).toContain("stay with a trusted person");
      expect(prompt).toContain("Never assume someone else knows");
    }
    expect(buildCall1SystemPrompt("c")).toContain("URGENT_SELF_HARM");
  });

  it("overrides the invitation to ask questions when the writer needs immediate help", () => {
    const message = buildCall1bUserMessage({
      entryText: "I need help staying safe right now. My sister is in the next room.",
      situationSummary: "You need immediate help and your sister is nearby.",
    });
    for (const prompt of [buildCall1SystemPrompt("b"), message]) {
      expect(prompt).toContain("In immediate danger, give only two safety statements");
      expect(prompt).toContain("Ask no questions");
      expect(prompt).toContain("set putOff to null");
    }
    expect(JOURNAL_CALL1B_SCHEMA.schema.properties.heartReflection.description).toContain("no questions in immediate danger");
  });
});

it("continues in chat with the situation and reflection, omitting the entry list preview", () => {
  const overview = journalResponses.title;
  const message = formatCall1ForChat({
    ...overview,
    ...journalResponses.heartReflection,
    ...journalResponses.scripture,
  });

  expect(message).toContain(`## ${overview.title}\n\n### Situation\n${overview.situationSummary}`);
  expect(message).not.toContain(overview.oneSentenceSummary);
  expect(message).toContain(journalResponses.heartReflection.heartReflection[0]);
});
