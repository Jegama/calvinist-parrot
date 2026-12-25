// Temporary first-reflection check for #128. Stop both browser requests and
// server writes even if the results review is delayed.
export const displayPilotStart = new Date("2026-12-25T00:00:00Z");
export const displayPilotEnd = new Date("2027-02-01T06:00:00Z");

export function inJournalDisplayPilot(registration: string | undefined, now = new Date()) {
  if (!registration) return false;
  const signup = new Date(registration);
  return signup >= displayPilotStart && signup <= now && now < displayPilotEnd;
}
