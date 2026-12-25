import { Prisma } from "@prisma/client";
import { reportingDay } from "./period";
import type { AccountRegistration } from "./registrations";

const dayMs = 24 * 60 * 60 * 1000;
export const weekMs = 7 * dayMs;
const monthMs = 30 * dayMs;

// Keep Appwrite identifiers and instants on the server. Both activation and
// adoption join against the same distinct registrations, including non-users.
export function signupRecords(accounts: AccountRegistration[]) {
  const rows = accounts.map(({ id, registeredAt }) => ({ id, registered: registeredAt.toISOString() }));
  return Prisma.sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS signup(id text, registered timestamptz)`;
}

type Maturity = "complete" | "repeat_pending" | "first_pending" | "unavailable";
type Cohort = {
  status: Maturity;
  startDay: string;
  endDay: string;
  signups: number;
  first: number | null;
  repeat: number | null;
};

// Each account belongs to just one row. A success source supplies the first
// and last distinct operations in [registration, registration + 30 days).
export function adoptionCohorts(
  accounts: AccountRegistration[],
  successes: Map<string, { first: Date; last: Date }>,
  coverage: Date,
  cutoff: Date,
) {
  const rows = new Map<Maturity, Cohort>();
  for (const { id, registeredAt } of accounts) {
    const age = +cutoff - +registeredAt;
    const status = registeredAt < coverage ? "unavailable"
      : age < weekMs ? "first_pending" : age < monthMs ? "repeat_pending" : "complete";
    const day = reportingDay(registeredAt);
    const row = rows.get(status) ?? {
      status, startDay: day, endDay: day, signups: 0,
      first: status === "complete" || status === "repeat_pending" ? 0 : null,
      repeat: status === "complete" ? 0 : null,
    };
    rows.set(status, row);
    row.signups++;
    if (day < row.startDay) row.startDay = day;
    if (day > row.endDay) row.endDay = day;
    const success = successes.get(id);
    if (row.first === null || !success || +success.first >= +registeredAt + weekMs) continue;
    row.first++;
    if (row.repeat !== null && reportingDay(success.last) > reportingDay(success.first)) row.repeat++;
  }
  return [...rows.values()].sort((a, b) => a.startDay.localeCompare(b.startDay)).map(row => ({
    ...row,
    firstRate: row.first === null ? null : row.first / row.signups,
    repeatRate: row.repeat === null || !row.first ? null : row.repeat / row.first,
  }));
}
