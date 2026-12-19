// The model, review form and household write endpoint share one vocabulary.
export const HERITAGE_TAG_OPTIONS = {
  circumstance: ["Parenting", "Sibling conflict", "School", "Sleep", "Mealtime", "Church", "Friendship", "Health", "Discipline moment", "Teaching moment"],
  heartIssue: ["Defiance", "Fear", "Anxiety", "Selfishness", "Anger", "Impatience", "Dishonesty", "Laziness", "Jealousy", "Pride"],
  virtue: ["Obedience", "Patience", "Gentleness", "Self-control", "Kindness", "Honesty", "Diligence", "Courage", "Contentment", "Generosity"],
  developmentalArea: ["Authority acceptance", "Social skills", "Motor skills", "Communication", "Independence", "Responsibility"],
} as const;

export type HeritageTags = Record<keyof typeof HERITAGE_TAG_OPTIONS, string[]>;
export const TAG_GROUPS = Object.keys(HERITAGE_TAG_OPTIONS) as (keyof HeritageTags)[];
export const MAX_TAGS_PER_GROUP = 3;

export function flattenKidsTags({ tags }: { tags: HeritageTags }): string[] {
  return TAG_GROUPS.flatMap(group => tags[group] ?? []);
}
