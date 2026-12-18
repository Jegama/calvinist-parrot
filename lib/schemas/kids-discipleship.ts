// lib/schemas/kids-discipleship.ts
// JSON schemas for Kids Discipleship LLM structured outputs - Phase 3
import { HERITAGE_TAG_OPTIONS, MAX_TAGS_PER_GROUP } from "@/lib/heritage-tags";

export const KIDS_CALL1_SCHEMA = {
  name: "parent_shepherding_schema",
  strict: true,
  schema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description:
          "A factual 1-2 sentence summary distinguishing the child's actions from the parent's response",
      },
      whatMightBeGoingOnInTheHeart: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 3,
        description:
          "Two or three brief, varied reflections for the parent grounded in the account, one sentence each",
      },
      gospelConnectionSuggestion: {
        type: "object",
        properties: {
          ageAppropriatePhrase: {
            type: "string",
            description:
              "6-20 simple words about what Jesus did or promised, spoken to the child as 'you'. Use first person for the speaker, never a family title.",
          },
          scriptureToShare: {
            type: "string",
            description:
              "An age-appropriate Scripture reference to share with the child",
          },
          explanation: {
            type: "string",
            description:
              "Brief explanation of how to connect this moment to the gospel",
          },
        },
        required: ["ageAppropriatePhrase", "scriptureToShare", "explanation"],
        additionalProperties: false,
      },
      parentShepherdingNextSteps: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 3,
        description: "2-3 practical, actionable next steps for the parent",
      },
      recommendedResources: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: {
              type: "string",
              enum: [
                "Shepherding a Child's Heart",
                "Parenting: 14 Gospel Principles That Can Radically Change Your Family",
                "The Disciple-Making Parent: A Comprehensive Guidebook for Raising Your Children to Love and Follow Jesus Christ",
              ],
              description: "The exact title of an endorsed parenting resource",
            },
            author: {
              type: "string",
              enum: ["Tedd Tripp", "Paul David Tripp", "Chap Bettis"],
              description: "The exact author of the endorsed parenting resource",
            },
            whyItFits: {
              type: "string",
              description:
                "One concise sentence explaining why this resource fits the parenting moment",
            },
          },
          required: ["title", "author", "whyItFits"],
          additionalProperties: false,
        },
        minItems: 1,
        maxItems: 2,
        description: "1-2 contextually relevant resources from the endorsed list",
      },
      scripture: {
        type: "array",
        items: {
          type: "object",
          properties: {
            reference: {
              type: "string",
              description: "Full Scripture reference (e.g., 'Proverbs 22:6')",
            },
            whyItApplies: {
              type: "string",
              description: "One-sentence explanation of why this passage applies",
            },
          },
          required: ["reference", "whyItApplies"],
          additionalProperties: false,
        },
        minItems: 2,
        maxItems: 3,
        description: "2-3 relevant Scripture passages for the parent",
      },
      encouragementForParent: {
        type: "string",
        description:
          "A warm, encouraging word for the parent (1-2 sentences)",
      },
      safetyFlags: {
        type: "array",
        items: { type: "string" },
        description:
          "Safety codes for urgent concerns only. Allowed: URGENT_SELF_HARM, URGENT_CHILD_SAFETY, URGENT_VIOLENCE_OR_ABUSE, URGENT_MEDICAL_EMERGENCY, URGENT_OTHER_IMMEDIATE_DANGER",
      },
    },
    required: [
      "summary",
      "whatMightBeGoingOnInTheHeart",
      "gospelConnectionSuggestion",
      "parentShepherdingNextSteps",
      "recommendedResources",
      "scripture",
      "encouragementForParent",
      "safetyFlags",
    ],
    additionalProperties: false,
  },
};

export const KIDS_CALL2_SCHEMA = {
  name: "kids_tags_and_prayer_schema",
  strict: true,
  schema: {
    type: "object",
    properties: {
      tags: {
        type: "object",
        properties: {
          circumstance: {
            type: "array",
            maxItems: MAX_TAGS_PER_GROUP,
            items: { type: "string", enum: HERITAGE_TAG_OPTIONS.circumstance },
            description: "0-3 circumstances explicitly described. Sibling conflict requires conflict.",
          },
          heartIssue: {
            type: "array",
            maxItems: MAX_TAGS_PER_GROUP,
            items: { type: "string", enum: HERITAGE_TAG_OPTIONS.heartIssue },
            description: "0-3 heart issues explicitly evidenced in the child alone. Empty if unclear or NURTURE. Omit inferred motives.",
          },
          virtue: {
            type: "array",
            maxItems: MAX_TAGS_PER_GROUP,
            items: { type: "string", enum: HERITAGE_TAG_OPTIONS.virtue },
            description: "0-3 virtues displayed by the child, including honest confession after wrongdoing in ADMONITION. Empty if unclear.",
          },
          developmentalArea: {
            type: "array",
            maxItems: MAX_TAGS_PER_GROUP,
            items: { type: "string", enum: HERITAGE_TAG_OPTIONS.developmentalArea },
            description: "0-3 developmental areas actually observed.",
          },
        },
        required: ["circumstance", "heartIssue", "virtue", "developmentalArea"],
        additionalProperties: false,
      },
      suggestedChildPrayerRequests: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: {
              type: "string",
              description:
                "Short prayer request title (3-7 words)",
            },
            notes: {
              type: "string",
              description:
                "1-2 sentences about this child's actual need or growth, with a distinct opening for each note",
            },
            linkedScripture: {
              type: ["string", "null"],
              description: "Optional Scripture reference related to this prayer need",
            },
          },
          required: ["title", "notes", "linkedScripture"],
          additionalProperties: false,
        },
        minItems: 2,
        maxItems: 4,
        description: "2-4 suggested prayer topics for this child with short titles and descriptions",
      },
      suggestedMonthlyVisionAdjustments: {
        type: "array",
        items: { type: "string" },
        maxItems: 2,
        description:
          "0-2 suggestions for adjusting the monthly vision based on this log",
      },
      parentConsistencyNote: {
        type: ["string", "null"],
        description:
          "Optional note about parent consistency patterns (null if not applicable)",
      },
    },
    required: [
      "tags",
      "suggestedChildPrayerRequests",
      "suggestedMonthlyVisionAdjustments",
      "parentConsistencyNote",
    ],
    additionalProperties: false,
  },
};
