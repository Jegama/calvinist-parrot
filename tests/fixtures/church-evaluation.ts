import type { ChurchEvaluationRaw, CoreDoctrineMap } from "@/types/church";

export const normalizedCore = {
  trinity: "true",
  gospel: "true",
  justification_by_faith: "true",
  christ_deity_humanity: "true",
  scripture_authority: "true",
  incarnation_virgin_birth: "true",
  atonement_necessary_sufficient: "true",
  resurrection_of_jesus: "true",
  return_and_judgment: "true",
  character_of_god: "true",
} satisfies CoreDoctrineMap;

export const rawEvaluation: ChurchEvaluationRaw = {
  metadata: {
    model: "gemini-3.6-flash",
    prompt_version: "2026-07-28",
    policy_version: "2026-07-26",
    evaluated_at: "2026-07-28T00:00:00.000Z",
    source_pages: [{
      requested_url: "https://example.church/",
      resolved_url: "https://example.church/",
      content_sha256: "abc123",
    }],
  },
  church: {
    name: "Example Church",
    website: "https://example.church/",
    addresses: [{
      street_1: "1 Church Way",
      street_2: null,
      city: "Austin",
      state: "TX",
      post_code: "78701",
      source_url: "https://example.church/visit",
    }],
    contacts: { phone: null, email: null },
    service_times: ["Sunday 10:00"],
    best_pages_for: {
      beliefs: "https://example.church/beliefs",
      confession: null,
      about: "https://example.church/about",
      leadership: "https://example.church/leadership",
    },
    denomination: {
      label: "Reformed Baptist",
      confidence: 0.9,
      signals: ["confession"],
    },
    confession: {
      adopted: true,
      name: "Second London Baptist Confession (1689)",
      source_url: "https://example.church/beliefs",
    },
    core_doctrines: normalizedCore,
    secondary: {
      baptism: null,
      governance: null,
      lords_supper: null,
      gifts: null,
      sanctification: null,
      continuity: null,
      security: null,
      atonement_model: null,
    },
    tertiary: {
      eschatology: null,
      worship_style: null,
      counseling: null,
      creation: null,
      christian_liberty: null,
      discipline: null,
      parachurch: null,
      marriage_roles: null,
    },
    badges: ["📜 Reformed"],
    notes: [],
  },
};
