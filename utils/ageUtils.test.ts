import { afterEach, expect, it, vi } from "vitest";
import { calculateAge, getAgeBracket, parseBirthdate } from "./ageUtils";

afterEach(() => vi.useRealTimers());

it.each([
  ["2020-02-29", "2020-02-29"],
  ["2020-02-29T00:00:00.000Z", "2020-02-29"],
  ["2020-02-29T06:00:00.000Z", "2020-02-29"], // Chicago
  ["2021-03-13T15:00:00.000Z", "2021-03-14"], // Tokyo
  ["2019-12-31T18:30:00.000Z", "2020-01-01"], // Kolkata
  ["2020-02-29T00:00:00+14:00", "2020-02-29"],
  ["2019-03-01T12:00:00.000Z", "2019-03-01"],
])("reads %s as the same calendar day on every host", (input, day) => {
  expect(parseBirthdate(input)?.toISOString()).toBe(day + "T00:00:00.000Z");
});

it.each(["", "not a date", "2021-02-29", "2021-04-31T00:00:00Z", "9999-01-01"])(
  "rejects an invalid or future birthday %s", input => {
    expect(parseBirthdate(input)).toBeNull();
  },
);

it("uses the same birthday for stored timestamps, profile dates and Heritage age brackets", () => {
  vi.useFakeTimers();
  const legacy = new Date("2019-12-31T15:00:00.000Z");
  vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
  expect(calculateAge(legacy)).toEqual({ years: 6, months: 11 });
  expect(getAgeBracket("2020-01-01")).toBe("EARLY_CHILDHOOD");
  vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
  expect(getAgeBracket(legacy)).toBe("MIDDLE_CHILDHOOD");
  expect(calculateAge("2020-01-01")).toEqual({ years: 7, months: 0 });
  expect(legacy.toISOString()).toBe("2019-12-31T15:00:00.000Z");
});

it("treats a child born today as a newborn on both sides of UTC midnight", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-01T03:30:00Z"));
  expect(calculateAge("2026-03-01")).toEqual({ years: 0, months: 0 });
  expect(parseBirthdate("2026-03-02")).toBeNull();
});
