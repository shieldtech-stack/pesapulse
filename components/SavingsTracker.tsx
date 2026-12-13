"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  DayStatus,
  MONTH_NAMES,
  SavingsAnalysis,
  SavingsConfig,
  SavingsDay,
  SavingsEntry,
  WEEKDAYS,
  clampRefDate,
  computeSavings,
  defaultConfig,
  formatMoney,
  isLeapYear,
  roundMoney,
  todayKey,
} from "@/lib/savings";

type TrackerTab = "upcoming" | "missed" | "variance";

const STATUS_RING: Record<DayStatus, string> = {
  exact: "bg-emerald-500/25 border-emerald-500/60 text-emerald-100",
  more: "bg-cyan-500/25 border-cyan-500/70 text-cyan-100",
  less: "bg-amber-500/25 border-amber-500/70 text-amber-100",
  missed: "bg-rose-500/25 border-rose-500/70 text-rose-100",
  future: "bg-slate-700/40 border-slate-600/50 text-slate-400",
};

const BADGE: Record<DayStatus | "none", string> = {
  exact: "bg-emerald-950/60 border-emerald-800 text-emerald-200",
  more: "bg-cyan-950/60 border-cyan-800 text-cyan-200",
  less: "bg-amber-950/60 border-amber-800 text-amber-200",
  missed: "bg-rose-950/60 border-rose-800 text-rose-200",
  future: "bg-slate-800/60 border-slate-700 text-slate-300",
  none: "bg-slate-800/60 border-slate-700 text-slate-300",
};

function statusLabel(day: SavingsDay, money: (v: number) => string): string {
  if (day.status === "exact") return "Exact Target";
  if (day.status === "more") return `Saved More (+${money(day.diff)})`;
  if (day.status === "less") return `Saved Less (${money(day.diff)})`;
  if (day.status === "missed") return "Unrecorded (Missed)";
  return "Upcoming";
}

export default function SavingsTracker({ userId }: { userId: string }) {
  const [config, setConfig] = useState<SavingsConfig>(defaultConfig);
  const [entries, setEntries] = useState<Record<string, SavingsEntry>>({});
  const [selectedKey, setSelectedKey] = useState<string>(todayKey());
  const [activeTab, setActiveTab] = useState<TrackerTab>("upcoming");
  const [filter, setFilter] = useState<"all" | DayStatus>("all");
  const [amountInput, setAmountInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setSyncing(true);
    const [cfgRes, entryRes] = await Promise.all([
      supabase.from("savings_config").select("*").eq("user_id", userId).maybeSingle(),
      supabase.from("savings_entries").select("day, amount, note"),
    ]);
    const err = cfgRes.error || entryRes.error;
    if (err) {
      setError(`Loading savings tracker failed: ${err.message}`);
      setSyncing(false);
      setLoading(false);
      return;
    }

    if (cfgRes.data) {
      const row = cfgRes.data as {
        year: number;
        mode: "forward" | "reverse";
        currency: SavingsConfig["currency"];
        unit: number;
        ref_date: string;
        catchup_window: number;
      };
      setConfig({
        year: Number(row.year),
        mode: row.mode === "reverse" ? "reverse" : "forward",
        currency: row.currency,
        unit: Number(row.unit),
        refDate: String(row.ref_date).slice(0, 10),
        catchupWindow: Number(row.catchup_window) || 14,
      });
    }

    const map: Record<string, SavingsEntry> = {};
    for (const row of (entryRes.data || []) as { day: string; amount: number | string; note: string | null }[]) {
      map[String(row.day).slice(0, 10)] = { amount: Number(row.amount), note: row.note || "" };
    }
    setEntries(map);
    setError("");
    setSyncing(false);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const entry = entries[selectedKey];
    setAmountInput(entry ? String(entry.amount) : "");
    setNoteInput(entry?.note || "");
  }, [selectedKey, entries]);

  const analysis: SavingsAnalysis = useMemo(() => computeSavings(config, entries), [config, entries]);
  const money = useCallback((v: number) => formatMoney(v, config.currency), [config.currency]);

  const saveEntry = useCallback(
    async (day: string, amount: number, note: string) => {
      const value = roundMoney(Math.max(0, amount));
      const cleanNote = note.trim();
      setEntries((prev) => ({ ...prev, [day]: { amount: value, note: cleanNote } }));
      setSyncing(true);
      const { error: err } = await supabase
        .from("savings_entries")
        .upsert({ user_id: userId, day, amount: value, note: cleanNote }, { onConflict: "user_id,day" });
      if (err) setError(`Saving ${day} failed: ${err.message}`);
      else setError("");
      setSyncing(false);
    },
    [userId]
  );

  const clearEntry = useCallback(
    async (day: string) => {
      setEntries((prev) => {
        const next = { ...prev };
        delete next[day];
        return next;
      });
      setSyncing(true);
      const { error: err } = await supabase
        .from("savings_entries")
        .delete()
        .eq("user_id", userId)
        .eq("day", day);
      if (err) setError(`Clearing ${day} failed: ${err.message}`);
      else setError("");
      setSyncing(false);
    },
    [userId]
  );

  const persistConfig = useCallback(
    async (next: SavingsConfig) => {
      setConfig(next);
      setSyncing(true);
      const { error: err } = await supabase.from("savings_config").upsert(
        {
          user_id: userId,
          year: next.year,
          mode: next.mode,
          currency: next.currency,
          unit: next.unit,
          ref_date: clampRefDate(next.refDate, next.year),
          catchup_window: next.catchupWindow,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (err) setError(`Saving settings failed: ${err.message}`);
      else setError("");
      setSyncing(false);
    },
    [userId]
  );

  const selectedDay =
    analysis.days.find((d) => d.key === selectedKey) || analysis.todayObj || analysis.days[0];
  const goalPct =
    analysis.annualGoal > 0 ? Math.min(100, (analysis.totalSaved / analysis.annualGoal) * 100) : 0;

  const daysLeftIncludingToday = analysis.daysLeftIncludingToday;

  function renderTabTable() {
    if (activeTab === "upcoming") {
      const upcoming = analysis.days.filter((d) => d.key >= analysis.refKey).slice(0, 14);
      if (!upcoming.length) {
        return <p className="p-4 text-sm text-slate-400">No upcoming days left in {config.year}.</p>;
      }
      return (
        <div className="overflow-auto max-h-96 rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-800 text-xs text-slate-400">
              <tr>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Day #</th>
                <th className="text-left p-2.5">Base Target</th>
                <th className="text-left p-2.5">Smooth Adjusted</th>
                <th className="text-left p-2.5">{analysis.deficit > 0 ? `${analysis.winDays}d Catch-Up` : "Fast Plan"}</th>
                <th className="text-left p-2.5">Adjustment</th>
                <th className="text-left p-2.5">Action</th>
              </tr>
            </thead>
            <tbody>
              {upcoming.map((d) => {
                const adjusted = d.recorded ? d.actual ?? 0 : analysis.adjustedMap[d.key] ?? d.target;
                const catchupAmt = d.recorded
                  ? d.actual ?? 0
                  : roundMoney(d.target + analysis.catchupExtraPerDay);
                const delta = d.recorded
                  ? "Logged"
                  : adjusted > d.target
                  ? `+${money(adjusted - d.target)}`
                  : adjusted < d.target
                  ? `-${money(d.target - adjusted)}`
                  : "Exact";
                return (
                  <tr key={d.key} className="border-t border-slate-800">
                    <td className="p-2.5">
                      <span className="font-semibold">{d.key}</span>
                      {d.isToday && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300">Today</span>
                      )}
                    </td>
                    <td className="p-2.5">Day {d.dayOfYear}</td>
                    <td className="p-2.5">{money(d.target)}</td>
                    <td className="p-2.5 font-semibold text-cyan-300">
                      {d.recorded ? `${money(d.actual ?? 0)} (Done)` : money(adjusted)}
                    </td>
                    <td className="p-2.5">{analysis.deficit > 0 && !d.recorded ? money(catchupAmt) : "-"}</td>
                    <td className="p-2.5 text-slate-400">{delta}</td>
                    <td className="p-2.5">
                      <button
                        onClick={() => setSelectedKey(d.key)}
                        className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    if (activeTab === "missed") {
      if (!analysis.missedDays.length) {
        return <p className="p-4 text-sm text-emerald-300">Zero unrecorded past days! Every day up to {analysis.refKey} has an entry.</p>;
      }
      return (
        <div className="overflow-auto max-h-96 rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-800 text-xs text-slate-400">
              <tr>
                <th className="text-left p-2.5">Missed Date</th>
                <th className="text-left p-2.5">Day #</th>
                <th className="text-left p-2.5">Scheduled Target</th>
                <th className="text-left p-2.5">Quick Action</th>
              </tr>
            </thead>
            <tbody>
              {[...analysis.missedDays].reverse().map((d) => (
                <tr key={d.key} className="border-t border-slate-800">
                  <td className="p-2.5 font-semibold">{d.key}</td>
                  <td className="p-2.5">Day {d.dayOfYear} (Rev #{d.reverseDay})</td>
                  <td className="p-2.5 text-rose-300">{money(d.target)}</td>
                  <td className="p-2.5 flex gap-2">
                    <button
                      onClick={() => saveEntry(d.key, d.target, "Backfilled")}
                      className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-700 text-emerald-200 text-xs"
                    >
                      Log {money(d.target)}
                    </button>
                    <button
                      onClick={() => setSelectedKey(d.key)}
                      className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs"
                    >
                      Custom
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (!analysis.varianceDays.length) {
      return <p className="p-4 text-sm text-slate-400">No days recorded above or below target yet.</p>;
    }
    return (
      <div className="overflow-auto max-h-96 rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-800 text-xs text-slate-400">
            <tr>
              <th className="text-left p-2.5">Date</th>
              <th className="text-left p-2.5">Scheduled</th>
              <th className="text-left p-2.5">Saved</th>
              <th className="text-left p-2.5">Difference</th>
              <th className="text-left p-2.5">Status</th>
              <th className="text-left p-2.5">Note</th>
              <th className="text-left p-2.5">Action</th>
            </tr>
          </thead>
          <tbody>
            {[...analysis.varianceDays].reverse().map((d) => (
              <tr key={d.key} className="border-t border-slate-800">
                <td className="p-2.5 font-semibold">{d.key}</td>
                <td className="p-2.5">{money(d.target)}</td>
                <td className="p-2.5">{money(d.actual ?? 0)}</td>
                <td className={`p-2.5 ${d.diff > 0 ? "text-cyan-300" : "text-amber-300"}`}>
                  {d.diff > 0 ? "+" : "-"}
                  {money(Math.abs(d.diff))}
                </td>
                <td className="p-2.5">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full border ${d.diff > 0 ? BADGE.more : BADGE.less}`}>
                    {d.diff > 0 ? "Saved More" : "Saved Less"}
                  </span>
                </td>
                <td className="p-2.5 text-slate-400">{d.note}</td>
                <td className="p-2.5">
                  <button
                    onClick={() => setSelectedKey(d.key)}
                    className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs"
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (loading) {
    return <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-sm text-slate-400">Loading savings tracker...</div>;
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start gap-3 bg-rose-950/60 border border-rose-800/70 rounded-xl p-3 text-xs text-rose-200">
          <div className="flex-1">
            <p className="break-words">{error}</p>
            <p className="mt-1 text-rose-300/70">
              If the tables are missing, run supabase/savings-tracker.sql in the Supabase SQL Editor.
            </p>
          </div>
          <button onClick={() => setError("")} className="text-rose-300/80 hover:text-rose-200">✕</button>
        </div>
      )}

      {/* Controls */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <div>
            <h2 className="font-semibold flex flex-wrap items-center gap-2">
              365 Adaptive Savings Tracker
              <span className="text-[11px] px-2.5 py-1 rounded-full bg-sky-500/15 border border-sky-800 text-sky-300 font-semibold">
                {config.mode === "forward" ? `Forward (1 → ${analysis.totalDays})` : `Reverse (${analysis.totalDays} → 1)`}
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Track daily incremental or reverse savings, missed days, surpluses and live catch-up targets.
              {syncing ? " · Saving..." : " · Synced"}
            </p>
          </div>
          <button onClick={load} className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium">
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          <label className="text-xs text-slate-400">
            Year
            <select
              value={config.year}
              onChange={(e) => {
                const year = Number(e.target.value);
                const refDate = clampRefDate(config.refDate, year);
                setSelectedKey(refDate);
                persistConfig({ ...config, year, refDate });
              }}
              className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm text-slate-100"
            >
              {Array.from({ length: 7 }, (_, i) => new Date().getFullYear() - 3 + i).map((y) => (
                <option key={y} value={y}>
                  {y}
                  {isLeapYear(y) ? " (366d)" : " (365d)"}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Schedule Mode
            <select
              value={config.mode}
              onChange={(e) => persistConfig({ ...config, mode: e.target.value as SavingsConfig["mode"] })}
              className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm text-slate-100"
            >
              <option value="forward">Forward (Jan→Dec)</option>
              <option value="reverse">Reverse (Jan→Dec)</option>
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Currency
            <select
              value={config.currency}
              onChange={(e) => persistConfig({ ...config, currency: e.target.value as SavingsConfig["currency"] })}
              className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm text-slate-100"
            >
              <option value="KES">KES</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Unit / Day #1
            <input
              type="number"
              min="0.01"
              step="any"
              value={config.unit}
              onChange={(e) => setConfig({ ...config, unit: Number(e.target.value) })}
              onBlur={() => persistConfig(config)}
              className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm text-slate-100"
            />
          </label>
          <label className="text-xs text-slate-400">
            Reference &quot;Today&quot;
            <input
              type="date"
              value={clampRefDate(config.refDate, config.year)}
              onChange={(e) => {
                if (!e.target.value) return;
                const refDate = clampRefDate(e.target.value, config.year);
                setSelectedKey(refDate);
                persistConfig({ ...config, refDate });
              }}
              className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm text-slate-100"
            />
          </label>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Total Saved vs Annual Goal</p>
          <p className="text-xl font-bold mt-1">{money(analysis.totalSaved)}</p>
          <p className="text-xs text-slate-400 mt-0.5">
            Goal: {money(analysis.annualGoal)} ({goalPct.toFixed(1)}%)
          </p>
          <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden mt-2">
            <div className="h-full bg-gradient-to-r from-sky-500 to-emerald-500" style={{ width: `${goalPct}%` }} />
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Schedule Variance (To Date)</p>
          <p
            className={`text-xl font-bold mt-1 ${
              analysis.scheduleVariance > 0.01 ? "text-cyan-300" : analysis.scheduleVariance < -0.01 ? "text-rose-300" : "text-emerald-300"
            }`}
          >
            {analysis.scheduleVariance >= 0 ? "+" : "-"}
            {money(Math.abs(analysis.scheduleVariance))}
          </p>
          <p className="text-xs text-slate-400 mt-0.5">Expected: {money(analysis.benchmarkExpected)}</p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Unrecorded (Missed) Days</p>
          <p className="text-xl font-bold mt-1 text-rose-300">
            {analysis.missedCount} day{analysis.missedCount === 1 ? "" : "s"}
          </p>
          <p className="text-xs text-slate-400 mt-0.5">Missed value: {money(analysis.missedScheduledSum)}</p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Saved More / Less Days</p>
          <p className="text-xl font-bold mt-1">
            <span className="text-cyan-300">{analysis.moreCount}</span> / <span className="text-amber-300">{analysis.lessCount}</span>
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            +{money(analysis.surplusSum)} more | -{money(analysis.shortfallSum)} less
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400">Remaining Days & Balance</p>
          <p className="text-xl font-bold mt-1">{money(analysis.remainingNeeded)}</p>
          <p className="text-xs text-slate-400 mt-0.5">{analysis.actionableRemaining.length} day(s) left to log</p>
        </div>
      </div>

      {/* Advisor + inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h3 className="font-semibold text-sm">Adaptive Advisor: What to Save &amp; When</h3>
            <span
              className={`text-[11px] px-2.5 py-1 rounded-full border font-semibold ${
                analysis.remainingNeeded <= 0
                  ? BADGE.exact
                  : analysis.deficit > 0.01
                  ? BADGE.missed
                  : analysis.surplus > 0.01
                  ? BADGE.more
                  : BADGE.exact
              }`}
            >
              {analysis.remainingNeeded <= 0
                ? "Annual Goal Reached"
                : analysis.deficit > 0.01
                ? `Behind by ${money(analysis.deficit)}`
                : analysis.surplus > 0.01
                ? `Ahead by ${money(analysis.surplus)}`
                : "Right on Target"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-400">Base Schedule ({analysis.refKey})</p>
              <p className="text-2xl font-bold mt-1">{money(analysis.todayObj?.target ?? 0)}</p>
              <p className="text-xs text-slate-400 mt-0.5">
                {analysis.todayObj
                  ? `Day ${analysis.todayObj.dayOfYear} of ${analysis.totalDays} (Reverse #${analysis.todayObj.reverseDay})`
                  : ""}
              </p>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-400">
                {analysis.todayObj?.recorded ? "Next Recommended Save" : "Recommended Save Today"}
              </p>
              <p className="text-2xl font-bold mt-1 text-cyan-300">
                {money(
                  analysis.remainingNeeded <= 0
                    ? 0
                    : analysis.todayObj?.recorded
                    ? analysis.nextActionDay
                      ? analysis.adjustedMap[analysis.nextActionDay.key] ?? analysis.nextActionDay.target
                      : 0
                    : analysis.todayRec
                )}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Smoothed to hit 100% by Dec 31</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
            <button
              onClick={() => {
                if (analysis.todayObj && !analysis.todayObj.recorded) {
                  saveEntry(analysis.todayObj.key, analysis.todayRec, "Adaptive recommended save");
                }
              }}
              disabled={!analysis.todayObj || analysis.todayObj.recorded || analysis.remainingNeeded <= 0}
              className="px-3 py-2 rounded-xl bg-sky-600 border border-sky-500 text-xs font-semibold disabled:opacity-40"
            >
              Log Recommended Today
            </button>
            <button
              onClick={() => {
                if (analysis.todayObj && !analysis.todayObj.recorded) {
                  saveEntry(analysis.todayObj.key, analysis.todayObj.target, "Base schedule save");
                }
              }}
              disabled={!analysis.todayObj || analysis.todayObj.recorded}
              className="px-3 py-2 rounded-xl bg-emerald-600 border border-emerald-500 text-xs font-semibold disabled:opacity-40"
            >
              Log Base Schedule Today
            </button>
            <span className="text-xs text-slate-400 ml-auto">
              {analysis.todayObj?.recorded
                ? `Today: ${analysis.todayObj.status.toUpperCase()} (${money(analysis.todayObj.actual ?? 0)})`
                : "Today not yet recorded"}
            </span>
          </div>

          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-sm space-y-2">
            <p className="font-semibold">Actionable Recovery &amp; Timing Options:</p>
            {analysis.remainingNeeded <= 0 ? (
              <p className="text-slate-300">
                Congratulations! You saved <strong>{money(analysis.totalSaved)}</strong> against your{" "}
                <strong>{money(analysis.annualGoal)}</strong> goal.
              </p>
            ) : analysis.deficit > 0.01 ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Catch-up speed:</span>
                  <select
                    value={config.catchupWindow}
                    onChange={(e) => persistConfig({ ...config, catchupWindow: Number(e.target.value) })}
                    className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs"
                  >
                    <option value={7}>Fast (7 days)</option>
                    <option value={14}>Balanced (14 days)</option>
                    <option value={30}>Gentle (30 days)</option>
                  </select>
                </div>
                <ul className="list-disc pl-5 space-y-1 text-xs text-slate-300">
                  <li>
                    <strong>Why you are behind:</strong> {analysis.missedCount} unrecorded day(s) ({money(analysis.missedScheduledSum)}) and{" "}
                    {analysis.lessCount} lower-than-target day(s) (-{money(analysis.shortfallSum)}), offset by +{money(analysis.surplusSum)} in surpluses.
                  </li>
                  <li>
                    <strong>Option 1 — Smooth Pace:</strong> Save {(analysis.smoothScale * 100).toFixed(1)}% of each remaining day&apos;s
                    scheduled amount
                    {analysis.nextActionDay ? ` (${money(analysis.adjustedMap[analysis.nextActionDay.key] ?? 0)} on ${analysis.nextActionDay.key})` : ""} through Dec 31.
                  </li>
                  <li>
                    <strong>Option 2 — {analysis.winDays}-Day Catch-Up:</strong> Add +{money(analysis.catchupExtraPerDay)}/day on top of each
                    day&apos;s target to be back on schedule by {analysis.catchupFinishDate}.
                  </li>
                  <li>
                    <strong>Option 3 — Backfill:</strong> Use the Unrecorded Days tab to clear past dates when extra cash comes in.
                  </li>
                </ul>
              </>
            ) : analysis.surplus > 0.01 ? (
              <ul className="list-disc pl-5 space-y-1 text-xs text-slate-300">
                <li>
                  <strong>Great momentum!</strong> You have a net cushion of +{money(analysis.surplus)} ahead of schedule.
                </li>
                <li>
                  <strong>Option 1 — Finish Early:</strong> Keep the base targets and you reach the goal on {analysis.projectedFinishDate}.
                </li>
                <li>
                  <strong>Option 2 — Ease Daily Load:</strong> Save only {(analysis.smoothScale * 100).toFixed(1)}% of each remaining base target.
                </li>
              </ul>
            ) : (
              <p className="text-xs text-slate-300">
                You are <strong>100% on schedule</strong>. Follow the base target each day to reach{" "}
                <strong>{money(analysis.annualGoal)}</strong> on Dec 31.
              </p>
            )}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h3 className="font-semibold text-sm">
              {selectedDay ? `${MONTH_NAMES[selectedDay.month]} ${selectedDay.day}, ${selectedDay.year}` : "Day Inspector"}
            </h3>
            <span className={`text-[11px] px-2.5 py-1 rounded-full border font-semibold ${selectedDay ? BADGE[selectedDay.status] : BADGE.none}`}>
              {selectedDay ? statusLabel(selectedDay, money) : "Unrecorded"}
            </span>
          </div>

          {selectedDay && (
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">Day of Year (Reverse)</p>
                <p className="text-sm font-bold mt-0.5">
                  Day #{selectedDay.dayOfYear} (Rev #{selectedDay.reverseDay})
                </p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">Scheduled Base Target</p>
                <p className="text-sm font-bold mt-0.5">{money(selectedDay.target)}</p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">Actual Saved</p>
                <p className="text-sm font-bold mt-0.5">{selectedDay.recorded ? money(selectedDay.actual ?? 0) : "Not recorded"}</p>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">Day Variance</p>
                <p
                  className={`text-sm font-bold mt-0.5 ${
                    !selectedDay.recorded
                      ? selectedDay.isPastOrToday
                        ? "text-rose-300"
                        : "text-slate-400"
                      : selectedDay.diff > 0
                      ? "text-cyan-300"
                      : selectedDay.diff < 0
                      ? "text-amber-300"
                      : "text-emerald-300"
                  }`}
                >
                  {!selectedDay.recorded
                    ? selectedDay.isPastOrToday
                      ? `-${money(selectedDay.target)}`
                      : "-"
                    : `${selectedDay.diff >= 0 ? "+" : "-"}${money(Math.abs(selectedDay.diff))}`}
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap gap-2 items-end">
              <label className="text-xs text-slate-400 flex-1 min-w-[130px]">
                Save Amount
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="Enter amount saved"
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
              </label>
              <button
                onClick={() => selectedDay && setAmountInput(String(selectedDay.target))}
                className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-semibold"
              >
                Use Target
              </button>
              <button
                onClick={() => {
                  if (!selectedDay || amountInput === "") return;
                  saveEntry(selectedDay.key, Number(amountInput), noteInput);
                }}
                className="px-3 py-2 rounded-xl bg-sky-600 border border-sky-500 text-xs font-semibold"
              >
                Save Entry
              </button>
              <button
                onClick={() => selectedDay && clearEntry(selectedDay.key)}
                className="px-3 py-2 rounded-xl bg-rose-900/80 border border-rose-700 text-xs font-semibold"
              >
                Mark Unrecorded
              </button>
            </div>
            <label className="text-xs text-slate-400 block">
              Note (optional)
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Side hustle bonus / skipped coffee"
                className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Lists */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3 mb-3">
          <button
            onClick={() => setActiveTab("upcoming")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              activeTab === "upcoming" ? "bg-slate-800 border-slate-700 text-slate-100" : "border-transparent text-slate-400"
            }`}
          >
            Upcoming 14-Day Adjusted Schedule
          </button>
          <button
            onClick={() => setActiveTab("missed")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              activeTab === "missed" ? "bg-slate-800 border-slate-700 text-slate-100" : "border-transparent text-slate-400"
            }`}
          >
            Unrecorded (Missed) Days
            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-200">{analysis.missedCount}</span>
          </button>
          <button
            onClick={() => setActiveTab("variance")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
              activeTab === "variance" ? "bg-slate-800 border-slate-700 text-slate-100" : "border-transparent text-slate-400"
            }`}
          >
            More / Less Days Log
            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-200">
              {analysis.moreCount + analysis.lessCount}
            </span>
          </button>
        </div>
        {renderTabTable()}
      </div>

      {/* Calendar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h3 className="font-semibold text-sm">Full Year Savings Map (Jan → Dec)</h3>
          <label className="text-xs text-slate-400 flex items-center gap-2">
            Filter:
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as "all" | DayStatus)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-100"
            >
              <option value="all">Show All Days</option>
              <option value="missed">Only Unrecorded</option>
              <option value="less">Only Saved Less</option>
              <option value="more">Only Saved More</option>
              <option value="exact">Only Exact</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-400">
          {[
            ["#22c55e", "Exact Target"],
            ["#06b6d4", "Saved More"],
            ["#f59e0b", "Saved Less"],
            ["#ef4444", "Unrecorded"],
            ["#475569", "Upcoming"],
          ].map(([color, label]) => (
            <span key={label} className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded" style={{ background: color }} />
              {label}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {MONTH_NAMES.map((monthName, m) => {
            const monthDays = analysis.days.filter((d) => d.month === m);
            const firstWeekday = new Date(config.year, m, 1).getDay();
            const mTarget = monthDays.reduce((s, d) => s + d.target, 0);
            const mSaved = monthDays.reduce((s, d) => s + (d.recorded ? d.actual ?? 0 : 0), 0);
            return (
              <div key={monthName} className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="flex justify-between items-center text-xs font-bold mb-2">
                  <span>{monthName}</span>
                  <span className="font-medium text-slate-400">
                    {money(mSaved)} / {money(mTarget)}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-slate-500 mb-1">
                  {WEEKDAYS.map((w, i) => (
                    <span key={`${w}-${i}`}>{w}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: firstWeekday }, (_, i) => (
                    <span key={`pad-${i}`} />
                  ))}
                  {monthDays.map((d) => {
                    const dimmed = filter !== "all" && d.status !== filter;
                    const ring =
                      d.key === selectedKey
                        ? "ring-2 ring-white"
                        : d.isToday
                        ? "ring-2 ring-sky-400"
                        : "";
                    return (
                      <button
                        key={d.key}
                        onClick={() => setSelectedKey(d.key)}
                        title={`${d.key} (Day #${d.dayOfYear})\nTarget: ${money(d.target)}\nSaved: ${
                          d.recorded ? money(d.actual ?? 0) : "Unrecorded"
                        }\nStatus: ${d.status.toUpperCase()}`}
                        className={`aspect-square rounded-md border text-[11px] font-semibold flex items-center justify-center hover:scale-105 transition-transform ${STATUS_RING[d.status]} ${ring} ${
                          dimmed ? "opacity-20" : ""
                        }`}
                      >
                        {d.day}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-slate-500">
          {daysLeftIncludingToday} day(s) remain in {config.year}. Data is saved to your Supabase account.
        </p>
      </div>
    </div>
  );
}
