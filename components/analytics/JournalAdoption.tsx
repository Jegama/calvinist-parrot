import type { AnalyticsReport } from "@/lib/analytics/report";
import { dayLabel, instantLabel, numberLabel, rateLabel } from "./format";

type Adoption = NonNullable<AnalyticsReport["metrics"]["journalAdoption"]>;
type Cohort = Adoption["cohorts"][number];

function result(row: Cohort, step: "first" | "repeat") {
  const count = row[step];
  if (count === null) return row.status === "unavailable" ? "Unavailable" : "Pending";
  const rate = step === "first" ? row.firstRate : row.repeatRate;
  const denominator = step === "first" ? row.signups : row.first;
  return <>{rateLabel(rate)} <span className="font-normal text-muted-foreground">({numberLabel(count)} of {numberLabel(denominator)})</span></>;
}

function DisplayCheck({ display, zone }: { display: Adoption["display"]; zone: string }) {
  if (!display) return <p className="text-sm text-muted-foreground">Display coverage unavailable for this period.</p>;
  return (
    <div className="space-y-2 border-t pt-4 text-sm">
      <h3 className="font-sans font-semibold">First reflection display check</h3>
      <p>This check covers {numberLabel(display.total)} first {display.total === 1 ? "reflection" : "reflections"} ready within seven days, including recent signups with pending windows.</p>
      <dl className="grid gap-2 sm:grid-cols-3">
        {([
          ["Shown during the original visit", display.original],
          ["First shown on return", display.onReturn],
          ["No display observed", display.unobserved],
        ] as const).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="font-semibold tabular-nums">{numberLabel(value)} · {rateLabel(display.total ? value / display.total : null)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">
        Signups and displays from {instantLabel(display.from, zone)} to {instantLabel(display.until, zone)}.
        {" "}A display means part of the completed reflection appeared on screen. It does not prove reading. Older tabs and lost requests can make the result inconclusive.
      </p>
    </div>
  );
}

export default function JournalAdoption({ report }: { report: AnalyticsReport }) {
  const { period, metrics: { journalAdoption: adoption, hero } } = report;
  return (
    <section aria-labelledby="adoption-heading" className="space-y-4">
      <div>
        <h2 id="adoption-heading" className="text-2xl font-semibold">Personal Journal adoption</h2>
        <p className="text-sm text-muted-foreground">
          {hero.newAccounts.current === null ? "Signups" : `${numberLabel(hero.newAccounts.current)} ${hero.newAccounts.current === 1 ? "signup" : "signups"}`} {period.startDay ? `from ${dayLabel(period.startDay)} to` : "through"} {dayLabel(period.endDay)}.
          {" "}Both windows start at signup. Repeat use requires a different entry on a later Chicago date.
        </p>
      </div>
      {!adoption ? <p>Adoption data unavailable.</p> : (
        <div className="space-y-4 rounded-lg border bg-card p-5">
          {adoption.cohorts.map(row => (
            <dl key={row.status} className="grid gap-3 border-b pb-4 text-sm tabular-nums sm:grid-cols-3">
              <div>
                <dt>Signups · {dayLabel(row.startDay)}{row.endDay !== row.startDay && ` – ${dayLabel(row.endDay)}`}</dt>
                <dd className="mt-1 text-lg font-semibold">{numberLabel(row.signups)}</dd>
              </div>
              <div>
                <dt>First reflection ready within 7 days</dt>
                <dd className="mt-1 text-lg font-semibold">{result(row, "first")}</dd>
              </div>
              <div>
                <dt>Repeat within 30 days</dt>
                <dd className="mt-1 text-lg font-semibold">{result(row, "repeat")}</dd>
              </div>
            </dl>
          ))}
          <p className="text-sm text-muted-foreground">
            Coverage began {instantLabel(adoption.coverageFrom, period.timeZone)}. The first rate uses all signups in the row. The repeat rate uses only accounts with a first reflection in that row.
            {" "}A ready reflection may never be read. Deleted entries can lower both counts.
          </p>
          <DisplayCheck display={adoption.display} zone={period.timeZone} />
        </div>
      )}
    </section>
  );
}
