export const annualPlanFields = [
  "characterGoal", "characterScripture", "characterAction",
  "competencyGoal", "competencyScripture", "competencyAction", "competencyType",
  "blessingsPlan", "consequencesPlan", "themeVerse",
];

export const monthlyVisionFields = [
  "memoryVerse", "characterFocus", "competencyFocus", "emphasize", "watchFor", "encourage", "correct", "reviewNotes",
];

// Undo in a previously blank control yields "" even when the initial
// value was null or absent. Preserve every character of non-empty text.
export function planRevisionFields(fields: object) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null && value !== ""));
}

// Creates include implicit database defaults. Patches only address the
// specified fields. Monthly review notes are saved separately by default.
export function samePlanFields(period: number | string, fields: object, saved: object, patch: boolean) {
  const keys = typeof period === "number" ? annualPlanFields : monthlyVisionFields;
  const submitted = fields as Record<string, unknown>;
  const current = saved as Record<string, unknown>;
  const compared = keys.filter(key => Object.hasOwn(submitted, key) || (!patch && key !== "reviewNotes"));
  return compared.length > 0 && compared.every(key => {
    const fallback = key === "competencyType" ? "PERSONAL" : null;
    const value = submitted[key] === undefined ? fallback : submitted[key];
    return (current[key] ?? "") === (value ?? "");
  });
}
