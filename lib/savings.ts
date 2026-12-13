export type ScheduleMode = "forward" | "reverse";
export type DayStatus = "exact" | "more" | "less" | "missed" | "future";

export interface SavingsConfig {
  year: number;
  mode: ScheduleMode;
  currency: "KES" | "USD" | "EUR" | "GBP";
  unit: number;
  refDate: string;
  catchupWindow: number;
}

export interface SavingsEntry {
  amount: number;
  note: string;
}

export interface SavingsDay {
  key: string;
  year: number;
  month: number;
  day: number;
  dayOfYear: number;
  reverseDay: number;
  target: number;
  recorded: boolean;
  actual: number | null;
  diff: number;
  note: string;
  status: DayStatus;
  isToday: boolean;
  isPastOrToday: boolean;
}

export interface SavingsAnalysis {
  days: SavingsDay[];
  totalDays: number;
  refKey: string;
  annualGoal: number;
  totalSaved: number;
  remainingNeeded: number;
  benchmarkExpected: number;
  scheduleVariance: number;
  exactCount: number;
  moreCount: number;
  lessCount: number;
  missedCount: number;
  futureCount: number;
  surplusSum: number;
  shortfallSum: number;
  missedScheduledSum: number;
  missedDays: SavingsDay[];
  varianceDays: SavingsDay[];
  actionableRemaining: SavingsDay[];
  adjustedMap: Record<string, number>;
  smoothScale: number;
  todayObj: SavingsDay | null;
  todayRec: number;
  nextActionDay: SavingsDay | null;
  deficit: number;
  surplus: number;
  winDays: number;
  catchupExtraPerDay: number;
  catchupFinishDate: string;
  projectedFinishDate: string;
  daysLeftIncludingToday: number;
}

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toKey(year: number, month0: number, day: number): string {
  return `${year}-${pad2(month0 + 1)}-${pad2(day)}`;
}

export function todayKey(): string {
  const now = new Date();
  return toKey(now.getFullYear(), now.getMonth(), now.getDate());
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

export function addDaysKey(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + delta);
  return toKey(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function clampRefDate(refKey: string, year: number): string {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  if (!refKey) return start;
  if (refKey < start) return start;
  if (refKey > end) return end;
  return refKey;
}

export function formatMoney(value: number, currency: string): string {
  const num = Number(value || 0);
  const whole = Math.abs(num - Math.round(num)) < 0.001;
  const formatted = num.toLocaleString("en-KE", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (currency === "USD") return `$${formatted}`;
  if (currency === "EUR") return `\u20AC${formatted}`;
  if (currency === "GBP") return `\u00A3${formatted}`;
  return `${currency} ${formatted}`;
}

export function defaultConfig(): SavingsConfig {
  return {
    year: new Date().getFullYear(),
    mode: "forward",
    currency: "KES",
    unit: 10,
    refDate: todayKey(),
    catchupWindow: 14,
  };
}

export function buildYearDays(config: SavingsConfig, entries: Record<string, SavingsEntry>) {
  const year = Number(config.year);
  const totalDays = daysInYear(year);
  const unit = Math.max(0.01, Number(config.unit) || 1);
  const refKey = clampRefDate(config.refDate, year);
  const days: SavingsDay[] = [];
  let dayIdx = 0;

  for (let m = 0; m < 12; m++) {
    const dim = daysInMonth(year, m);
    for (let d = 1; d <= dim; d++) {
      dayIdx++;
      const key = toKey(year, m, d);
      const reverseIdx = totalDays - dayIdx + 1;
      const multiplier = config.mode === "forward" ? dayIdx : reverseIdx;
      const target = roundMoney(multiplier * unit);
      const entry = entries[key];
      const recorded = !!entry && Number.isFinite(Number(entry.amount));
      const actual = recorded ? roundMoney(Number(entry.amount)) : null;
      const isPastOrToday = key <= refKey;
      const isToday = key === refKey;

      let status: DayStatus = "future";
      let diff = 0;
      if (recorded && actual !== null) {
        diff = roundMoney(actual - target);
        if (Math.abs(diff) < 0.005) {
          status = "exact";
          diff = 0;
        } else {
          status = diff > 0 ? "more" : "less";
        }
      } else if (isPastOrToday) {
        status = "missed";
      }

      days.push({
        key,
        year,
        month: m,
        day: d,
        dayOfYear: dayIdx,
        reverseDay: reverseIdx,
        target,
        recorded,
        actual,
        diff,
        note: entry?.note || "",
        status,
        isToday,
        isPastOrToday,
      });
    }
  }

  return { days, totalDays, refKey };
}

export function computeSavings(
  config: SavingsConfig,
  entries: Record<string, SavingsEntry>
): SavingsAnalysis {
  const { days, totalDays, refKey } = buildYearDays(config, entries);

  let annualGoal = 0;
  let totalSaved = 0;
  let expectedToDate = 0;
  let expectedUpToYesterday = 0;
  let exactCount = 0;
  let moreCount = 0;
  let lessCount = 0;
  let missedCount = 0;
  let futureCount = 0;
  let surplusSum = 0;
  let shortfallSum = 0;
  let missedScheduledSum = 0;

  const actionableRemaining: SavingsDay[] = [];
  const missedDays: SavingsDay[] = [];
  const varianceDays: SavingsDay[] = [];
  let todayObj: SavingsDay | null = null;

  for (const day of days) {
    annualGoal += day.target;
    if (day.recorded && day.actual !== null) totalSaved += day.actual;
    if (day.isToday) todayObj = day;
    if (day.key <= refKey) expectedToDate += day.target;
    if (day.key < refKey) expectedUpToYesterday += day.target;

    if (day.status === "exact") exactCount++;
    else if (day.status === "more") {
      moreCount++;
      surplusSum += day.diff;
      varianceDays.push(day);
    } else if (day.status === "less") {
      lessCount++;
      shortfallSum += Math.abs(day.diff);
      varianceDays.push(day);
    } else if (day.status === "missed") {
      missedCount++;
      missedScheduledSum += day.target;
      missedDays.push(day);
    } else {
      futureCount++;
    }

    if (day.key >= refKey && !day.recorded) actionableRemaining.push(day);
  }

  annualGoal = roundMoney(annualGoal);
  totalSaved = roundMoney(totalSaved);
  const remainingNeeded = roundMoney(Math.max(0, annualGoal - totalSaved));

  const benchmarkExpected = todayObj && todayObj.recorded ? expectedToDate : expectedUpToYesterday;
  const scheduleVariance = roundMoney(totalSaved - benchmarkExpected);

  const remainingBaseSum = roundMoney(actionableRemaining.reduce((s, d) => s + d.target, 0));
  const smoothScale = remainingBaseSum > 0 ? remainingNeeded / remainingBaseSum : 0;

  const adjustedMap: Record<string, number> = {};
  if (remainingNeeded <= 0) {
    for (const d of actionableRemaining) adjustedMap[d.key] = 0;
  } else if (actionableRemaining.length > 0) {
    if (remainingBaseSum > 0) {
      for (const d of actionableRemaining) adjustedMap[d.key] = roundMoney(d.target * smoothScale);
    } else {
      const even = roundMoney(remainingNeeded / actionableRemaining.length);
      for (const d of actionableRemaining) adjustedMap[d.key] = even;
    }
  }

  const nextActionDay = actionableRemaining[0] || null;
  const todayRec = todayObj
    ? todayObj.recorded
      ? 0
      : adjustedMap[todayObj.key] ?? todayObj.target
    : 0;

  const deficit = scheduleVariance < 0 ? Math.abs(scheduleVariance) : 0;
  const surplus = scheduleVariance > 0 ? scheduleVariance : 0;

  const daysLeftIncludingToday = days.filter((d) => d.key >= refKey).length;
  const winDays = Math.max(1, Math.min(Number(config.catchupWindow) || 14, daysLeftIncludingToday));
  const catchupExtraPerDay = deficit > 0 ? roundMoney(deficit / winDays) : 0;
  const catchupFinishDate = addDaysKey(refKey, winDays - 1);

  let projectedFinishDate = `${config.year}-12-31`;
  if (surplus > 0 && remainingNeeded > 0) {
    let cum = totalSaved;
    for (const d of days) {
      if (d.key >= refKey && !d.recorded) {
        cum += d.target;
        if (cum >= annualGoal) {
          projectedFinishDate = d.key;
          break;
        }
      }
    }
  } else if (remainingNeeded === 0) {
    projectedFinishDate = refKey;
  }

  return {
    days,
    totalDays,
    refKey,
    annualGoal,
    totalSaved,
    remainingNeeded,
    benchmarkExpected,
    scheduleVariance,
    exactCount,
    moreCount,
    lessCount,
    missedCount,
    futureCount,
    surplusSum: roundMoney(surplusSum),
    shortfallSum: roundMoney(shortfallSum),
    missedScheduledSum: roundMoney(missedScheduledSum),
    missedDays,
    varianceDays,
    actionableRemaining,
    adjustedMap,
    smoothScale,
    todayObj,
    todayRec,
    nextActionDay,
    deficit,
    surplus,
    winDays,
    catchupExtraPerDay,
    catchupFinishDate,
    projectedFinishDate,
    daysLeftIncludingToday,
  };
}
