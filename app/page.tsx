"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase, supabaseEnvMissing } from "@/lib/supabase";
import {
  DEFAULT_CATEGORY_BUDGETS,
  EXPENSE_CATEGORIES,
  Frequency,
  INCOME_CATEGORIES,
  Loan,
  RecurringRule,
  SavingsGoal,
  Transaction,
  TxType,
  Wallet,
} from "@/lib/types";
import {
  addDaysISO,
  addMonthsISO,
  analyzeInsights,
  computeBalances,
  fmtKES,
  parseMpesaSms,
  todayISO,
} from "@/lib/analytics";
import SavingsTracker from "@/components/SavingsTracker";

type Tab = "insights" | "savings" | "transactions" | "recurring" | "transfers_debt_goals" | "budgets";

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [todayStr, setTodayStr] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMsg, setAuthMsg] = useState("");

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [recurring, setRecurring] = useState<RecurringRule[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [overallBudget, setOverallBudget] = useState<number>(35000);
  const [categoryBudgets, setCategoryBudgets] = useState<Record<string, number>>(DEFAULT_CATEGORY_BUDGETS);
  const [syncing, setSyncing] = useState(false);
  const [dbError, setDbError] = useState("");
  const [dbNotice, setDbNotice] = useState("");
  const [activeTab, setActiveTab] = useState<Tab>("insights");

  const [txType, setTxType] = useState<"expense" | "income">("expense");
  const [txWallet, setTxWallet] = useState<Wallet>("mpesa");
  const [txItem, setTxItem] = useState("");
  const [txAmount, setTxAmount] = useState("");
  const [txFee, setTxFee] = useState("0");
  const [txDate, setTxDate] = useState("");
  const [txCategory, setTxCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [smsText, setSmsText] = useState("");

  const [filterWallet, setFilterWallet] = useState<"all" | Wallet>("all");
  const [filterType, setFilterType] = useState<"all" | TxType>("all");

  const [trFrom, setTrFrom] = useState<Wallet>("mpesa");
  const [trAmount, setTrAmount] = useState("");
  const [trFee, setTrFee] = useState("0");
  const [trNote, setTrNote] = useState("Agent Withdrawal");
  const [trDate, setTrDate] = useState("");

  const [recName, setRecName] = useState("");
  const [recAmount, setRecAmount] = useState("");
  const [recType, setRecType] = useState<"expense" | "income">("expense");
  const [recWallet, setRecWallet] = useState<Wallet>("mpesa");
  const [recCategory, setRecCategory] = useState<string>(EXPENSE_CATEGORIES[3]);
  const [recFreq, setRecFreq] = useState<Frequency>("monthly");
  const [recDue, setRecDue] = useState("");

  const [loanLender, setLoanLender] = useState("Fuliza M-Pesa");
  const [loanPrincipal, setLoanPrincipal] = useState("");
  const [loanFees, setLoanFees] = useState("0");
  const [loanDue, setLoanDue] = useState("");

  const [goalName, setGoalName] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalDate, setGoalDate] = useState("");

  useEffect(() => {
    const t = todayISO();
    setTodayStr(t);
    setTxDate(t);
    setTrDate(t);
    setRecDue(t);

    if (supabaseEnvMissing) {
      setAuthLoading(false);
      return;
    }

    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user ?? null);
      setAuthLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  /** Surface a Supabase/Postgres error instead of silently doing nothing. */
  const reportError = useCallback((where: string, error: { message: string } | null) => {
    if (!error) return false;
    console.error(`[pesapulse] ${where} failed:`, error);
    setDbError(`${where} failed: ${error.message}`);
    return true;
  }, []);

  const loadAllData = useCallback(async (uid: string) => {
    setSyncing(true);
    const [txRes, recRes, bgtRes, loanRes, goalRes] = await Promise.all([
      supabase.from("transactions").select("*").order("tx_date", { ascending: false }),
      supabase.from("recurring_rules").select("*").order("next_due_date", { ascending: true }),
      supabase.from("budgets").select("*").eq("user_id", uid).maybeSingle(),
      supabase.from("loans").select("*").order("created_at", { ascending: false }),
      supabase.from("savings_goals").select("*").order("created_at", { ascending: false }),
    ]);

    const readError = txRes.error || recRes.error || bgtRes.error || loanRes.error || goalRes.error;
    if (reportError("Loading data", readError || null)) {
      setSyncing(false);
      return;
    }
    setDbError("");

    let loadedRules = (recRes.data || []) as RecurringRule[];
    const today = todayISO();
    let postedAny = false;

    for (const rule of loadedRules) {
      if (!rule.active) continue;
      let currentDue = rule.next_due_date;
      let safety = 0;

      while (currentDue <= today && safety < 15) {
        const nextDue =
          rule.frequency === "daily"
            ? addDaysISO(currentDue, 1)
            : rule.frequency === "weekly"
            ? addDaysISO(currentDue, 7)
            : addMonthsISO(currentDue, 1);

        const { data: updated } = await supabase
          .from("recurring_rules")
          .update({ next_due_date: nextDue })
          .eq("id", rule.id)
          .eq("next_due_date", currentDue)
          .select();

        if (!updated || updated.length === 0) break;

        await supabase.from("transactions").insert({
          user_id: uid,
          type: rule.type,
          wallet: rule.wallet,
          item: rule.name,
          amount: rule.amount,
          fee: 0,
          category: rule.category,
          tx_date: currentDue,
          recurring_id: rule.id,
        });

        currentDue = nextDue;
        postedAny = true;
        safety++;
      }
    }

    if (postedAny) {
      const [refTx, refRec] = await Promise.all([
        supabase.from("transactions").select("*").order("tx_date", { ascending: false }),
        supabase.from("recurring_rules").select("*").order("next_due_date", { ascending: true }),
      ]);
      setTransactions((refTx.data || []) as Transaction[]);
      loadedRules = (refRec.data || []) as RecurringRule[];
    } else {
      setTransactions((txRes.data || []) as Transaction[]);
    }

    setRecurring(loadedRules);
    setLoans((loanRes.data || []) as Loan[]);
    setGoals((goalRes.data || []) as SavingsGoal[]);

    if (bgtRes.data) {
      setOverallBudget(Number(bgtRes.data.overall_budget));
      setCategoryBudgets({ ...DEFAULT_CATEGORY_BUDGETS, ...(bgtRes.data.category_budgets || {}) });
    }
    setSyncing(false);
  }, [reportError]);

  useEffect(() => {
    if (user) loadAllData(user.id);
  }, [user, loadAllData]);

  const balances = useMemo(() => computeBalances(transactions), [transactions]);
  const analysis = useMemo(() => {
    if (!todayStr) {
      return {
        totalExpense: 0,
        totalIncome: 0,
        totalSavedThisMonth: 0,
        totalDebt: 0,
        byCategory: {} as Record<string, number>,
        repeatedItems: [],
        alerts: [],
        suggestions: [],
        potentialMonthlySavings: 0,
      };
    }
    return analyzeInsights({ today: todayStr, transactions, recurring, overallBudget, categoryBudgets, loans, goals });
  }, [todayStr, transactions, recurring, overallBudget, categoryBudgets, loans, goals]);

  async function handleAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthMsg("");
    if (authMode === "login") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setAuthMsg(error.message);
    } else {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) setAuthMsg(error.message);
      else setAuthMsg("Account created! Sign in or check your email if confirmation is enabled.");
    }
  }

  function handleParseSms() {
    const parsed = parseMpesaSms(smsText);
    if (!parsed) return;

    if (parsed.kind === "loan") {
      setLoanLender(parsed.lender);
      setLoanPrincipal(String(parsed.principal));
      setLoanFees(String(parsed.fees));
      setActiveTab("transfers_debt_goals");
      setSmsText("");
      return;
    }

    if (parsed.kind === "transaction" && parsed.type === "transfer") {
      setTrFrom("mpesa");
      setTrAmount(String(parsed.amount));
      setTrFee(String(parsed.fee));
      setTrNote(parsed.item);
      setActiveTab("transfers_debt_goals");
      setSmsText("");
      return;
    }

    if (parsed.kind === "transaction") {
      setTxType(parsed.type === "income" ? "income" : "expense");
      setTxWallet("mpesa");
      setTxAmount(String(parsed.amount));
      setTxFee(String(parsed.fee));
      setTxItem(parsed.item);
      setTxCategory(parsed.category);
      setSmsText("");
    }
  }

  async function addTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !txItem.trim() || !txAmount) return;
    const { error } = await supabase.from("transactions").insert({
      user_id: user.id,
      type: txType,
      wallet: txWallet,
      item: txItem.trim(),
      amount: parseFloat(txAmount),
      fee: parseFloat(txFee || "0"),
      category: txCategory,
      tx_date: txDate || todayISO(),
    });
    if (reportError("Saving transaction", error)) return;
    setDbNotice("Transaction saved");
    setTxItem("");
    setTxAmount("");
    setTxFee("0");
    loadAllData(user.id);
  }

  async function addTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !trAmount) return;
    const toWallet: Wallet = trFrom === "mpesa" ? "cash" : "mpesa";
    const { error } = await supabase.from("transactions").insert({
      user_id: user.id,
      type: "transfer",
      wallet: trFrom,
      to_wallet: toWallet,
      amount: parseFloat(trAmount),
      fee: parseFloat(trFee || "0"),
      item: trNote.trim() || `${trFrom.toUpperCase()} -> ${toWallet.toUpperCase()}`,
      category: "M-Pesa / Bank Fees",
      tx_date: trDate || todayISO(),
    });
    if (reportError("Saving transfer", error)) return;
    setDbNotice("Transfer saved");
    setTrAmount("");
    setTrFee("0");
    loadAllData(user.id);
  }

  async function deleteTx(id: string) {
    if (!user) return;
    const { error } = await supabase.from("transactions").delete().eq("id", id);
    if (reportError("Deleting transaction", error)) return;
    loadAllData(user.id);
  }

  async function addRecurring(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !recName.trim() || !recAmount) return;
    const { error } = await supabase.from("recurring_rules").insert({
      user_id: user.id,
      name: recName.trim(),
      amount: parseFloat(recAmount),
      type: recType,
      wallet: recWallet,
      category: recCategory,
      frequency: recFreq,
      next_due_date: recDue || todayISO(),
      active: true,
    });
    if (reportError("Saving recurring rule", error)) return;
    setDbNotice("Recurring rule saved");
    setRecName("");
    setRecAmount("");
    loadAllData(user.id);
  }

  async function toggleRec(rule: RecurringRule) {
    if (!user) return;
    const { error } = await supabase.from("recurring_rules").update({ active: !rule.active }).eq("id", rule.id);
    if (reportError("Updating recurring rule", error)) return;
    loadAllData(user.id);
  }

  async function deleteRec(id: string) {
    if (!user) return;
    const { error } = await supabase.from("recurring_rules").delete().eq("id", id);
    if (reportError("Deleting recurring rule", error)) return;
    loadAllData(user.id);
  }

  async function addLoan(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !loanLender.trim() || !loanPrincipal) return;
    const { error } = await supabase.from("loans").insert({
      user_id: user.id,
      lender: loanLender.trim(),
      principal: parseFloat(loanPrincipal),
      fees: parseFloat(loanFees || "0"),
      repaid: 0,
      due_date: loanDue || null,
      status: "active",
    });
    if (reportError("Saving loan", error)) return;
    setDbNotice("Loan saved");
    setLoanPrincipal("");
    setLoanFees("0");
    setLoanDue("");
    loadAllData(user.id);
  }

  async function repayLoan(loan: Loan) {
    if (!user) return;
    const remaining = Math.max(0, Number(loan.principal) + Number(loan.fees) - Number(loan.repaid));
    const amtStr = prompt(`Enter repayment amount for ${loan.lender} (Remaining: ${fmtKES(remaining)})`, String(remaining));
    if (!amtStr) return;
    const payAmt = parseFloat(amtStr);
    if (isNaN(payAmt) || payAmt <= 0) return;

    const walletChoice = confirm("Click OK to pay via M-Pesa, or Cancel to pay via Cash") ? "mpesa" : "cash";
    const newRepaid = Number(loan.repaid) + payAmt;
    const totalOwed = Number(loan.principal) + Number(loan.fees);

    const [loanRes, txRes] = await Promise.all([
      supabase.from("loans").update({ repaid: newRepaid, status: newRepaid >= totalOwed ? "paid" : "active" }).eq("id", loan.id),
      supabase.from("transactions").insert({
        user_id: user.id,
        type: "expense",
        wallet: walletChoice,
        item: `Repay ${loan.lender}`,
        amount: payAmt,
        fee: 0,
        category: "Loan / Fuliza Repayment",
        tx_date: todayISO(),
      }),
    ]);
    if (reportError("Recording loan repayment", loanRes.error || txRes.error)) return;
    setDbNotice("Loan repayment recorded");
    loadAllData(user.id);
  }

  async function addGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !goalName.trim() || !goalTarget) return;
    const { error } = await supabase.from("savings_goals").insert({
      user_id: user.id,
      name: goalName.trim(),
      target_amount: parseFloat(goalTarget),
      saved_amount: 0,
      target_date: goalDate || null,
    });
    if (reportError("Saving goal", error)) return;
    setDbNotice("Goal saved");
    setGoalName("");
    setGoalTarget("");
    setGoalDate("");
    loadAllData(user.id);
  }

  async function contributeGoal(goal: SavingsGoal) {
    if (!user) return;
    const amtStr = prompt(`How much (KES) to add to "${goal.name}"?`, "1000");
    if (!amtStr) return;
    const amt = parseFloat(amtStr);
    if (isNaN(amt) || amt <= 0) return;
    const walletChoice: Wallet = confirm("OK = from M-Pesa | Cancel = from Cash") ? "mpesa" : "cash";

    const [goalRes, txRes] = await Promise.all([
      supabase.from("savings_goals").update({ saved_amount: Number(goal.saved_amount) + amt }).eq("id", goal.id),
      supabase.from("transactions").insert({
        user_id: user.id,
        type: "goal_contribution",
        wallet: walletChoice,
        item: `Goal: ${goal.name}`,
        amount: amt,
        fee: 0,
        category: "Savings Goal",
        tx_date: todayISO(),
      }),
    ]);
    if (reportError("Recording contribution", goalRes.error || txRes.error)) return;
    setDbNotice("Contribution recorded");
    loadAllData(user.id);
  }

  async function saveBudgets(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    const { error } = await supabase.from("budgets").upsert({
      user_id: user.id,
      overall_budget: overallBudget,
      category_budgets: categoryBudgets,
      updated_at: new Date().toISOString(),
    });
    if (reportError("Saving budgets", error)) return;
    setDbNotice("Budgets saved");
    loadAllData(user.id);
  }

  if (authLoading) {
    return <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">Loading...</div>;
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <h1 className="text-2xl font-bold">PesaPulse Cloud</h1>
          <p className="text-sm text-slate-400">Sync Cash, M-Pesa, Transfers, Fuliza & Savings Goals across all devices.</p>
          {supabaseEnvMissing ? (
            <div className="rounded-xl border border-amber-800 bg-amber-950/50 p-3 space-y-2">
              <p className="text-sm font-semibold text-amber-200">Supabase is not set up</p>
              <p className="text-xs text-amber-100/90">
                Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to
                your hosting settings for all environments, then redeploy.
              </p>
            </div>
          ) : (
          <form onSubmit={handleAuth} className="space-y-3">
            <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm" />
            <input type="password" required minLength={6} placeholder="Password (min 6 chars)" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm" />
            <button type="submit" className="w-full bg-emerald-500 text-slate-950 font-semibold rounded-xl py-2.5 text-sm hover:bg-emerald-400">
              {authMode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>
          )}
          {authMsg && <p className="text-xs text-amber-300">{authMsg}</p>}
          {!supabaseEnvMissing && (
            <button onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")} className="text-xs text-sky-400 hover:underline">
              {authMode === "login" ? "Need an account? Sign up" : "Already have an account? Sign in"}
            </button>
          )}
        </div>
      </div>
    );
  }

  const uniqueItems = [...new Set(transactions.map((t) => t.item))].slice(0, 40);
  const filteredTxs = transactions.filter(
    (t) => (filterWallet === "all" || t.wallet === filterWallet) && (filterType === "all" || t.type === filterType)
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">PesaPulse Cloud</h1>
            <p className="text-xs text-slate-400">{user.email} · {syncing ? "Syncing..." : "Synced"}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => loadAllData(user.id)} className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium">Refresh</button>
            <button onClick={() => supabase.auth.signOut()} className="px-3 py-1.5 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-200 text-xs font-medium">Sign Out</button>
          </div>
        </header>

        {dbError && (
          <div className="flex items-start gap-3 bg-rose-950/60 border border-rose-800/70 rounded-xl p-3">
            <div className="flex-1">
              <p className="text-xs font-semibold text-rose-200">Database error</p>
              <p className="text-xs text-rose-300/90 mt-0.5 break-words">{dbError}</p>
              <p className="text-[11px] text-rose-300/60 mt-1">
                If this says &quot;permission denied for table …&quot;, open the Supabase SQL Editor and run{" "}
                <code className="text-rose-200">supabase/fix-grants.sql</code>. Then sign out and sign in again.
              </p>
              {dbError.includes("permission denied") && (
                <a
                  href="https://supabase.com/dashboard/project/sijyiyldcizwjtxlzhsy/sql/new"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block mt-2 text-[11px] font-medium text-rose-100 underline"
                >
                  Open Supabase SQL Editor
                </a>
              )}
            </div>
            <button onClick={() => setDbError("")} className="text-rose-300/80 hover:text-rose-200 text-xs">✕</button>
          </div>
        )}
        {dbNotice && !dbError && (
          <button
            onClick={() => setDbNotice("")}
            className="w-full text-left bg-emerald-950/60 border border-emerald-800/70 rounded-xl px-3 py-2 text-xs text-emerald-200"
          >
            {dbNotice} · tap to dismiss
          </button>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-400 uppercase">M-Pesa</p>
            <p className="text-xl font-bold text-emerald-400 mt-1">{fmtKES(balances.mpesaBalance)}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-400 uppercase">Cash</p>
            <p className="text-xl font-bold text-amber-400 mt-1">{fmtKES(balances.cashBalance)}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-400 uppercase">Month Spend</p>
            <p className="text-xl font-bold text-rose-400 mt-1">{fmtKES(analysis.totalExpense)}</p>
            <p className="text-xs text-slate-400">Limit: {fmtKES(overallBudget)}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
            <p className="text-xs text-slate-400 uppercase">Month Income</p>
            <p className="text-xl font-bold text-emerald-400 mt-1">{fmtKES(analysis.totalIncome)}</p>
            <p className="text-xs text-slate-400">Saved: {fmtKES(analysis.totalSavedThisMonth)}</p>
          </div>
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 col-span-2 lg:col-span-1">
            <p className="text-xs text-slate-400 uppercase">Active Debt / Fuliza</p>
            <p className={`text-xl font-bold mt-1 ${analysis.totalDebt > 0 ? "text-rose-400" : "text-slate-300"}`}>{fmtKES(analysis.totalDebt)}</p>
          </div>
        </div>

        {analysis.alerts.length > 0 && (
          <div className="space-y-2">
            {analysis.alerts.map((a, idx) => (
              <div key={idx} className={`rounded-xl px-4 py-2.5 text-sm border ${a.level === "danger" ? "bg-rose-950/50 border-rose-800 text-rose-200" : a.level === "warn" ? "bg-amber-950/50 border-amber-800 text-amber-200" : "bg-emerald-950/40 border-emerald-800 text-emerald-200"}`}>
                {a.msg}
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4 ${activeTab === "savings" ? "hidden" : "lg:col-span-4"}`}>
            <h2 className="font-semibold">On-the-Fly Entry</h2>
            <form onSubmit={addTransaction} className="space-y-3">
              <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
                <button type="button" onClick={() => { setTxType("expense"); setTxCategory(EXPENSE_CATEGORIES[0]); }} className={`py-1.5 rounded-lg text-xs font-semibold ${txType === "expense" ? "bg-rose-500/20 text-rose-300" : "text-slate-400"}`}>Expense</button>
                <button type="button" onClick={() => { setTxType("income"); setTxCategory(INCOME_CATEGORIES[0]); }} className={`py-1.5 rounded-lg text-xs font-semibold ${txType === "income" ? "bg-emerald-500/20 text-emerald-300" : "text-slate-400"}`}>Income</button>
              </div>
              <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800">
                <button type="button" onClick={() => setTxWallet("mpesa")} className={`py-1.5 rounded-lg text-xs font-semibold ${txWallet === "mpesa" ? "bg-emerald-500/20 text-emerald-300" : "text-slate-400"}`}>M-Pesa</button>
                <button type="button" onClick={() => setTxWallet("cash")} className={`py-1.5 rounded-lg text-xs font-semibold ${txWallet === "cash" ? "bg-amber-500/20 text-amber-300" : "text-slate-400"}`}>Cash</button>
              </div>
              <div>
                <label className="text-xs text-slate-400">Item / Source</label>
                <input list="items-dl" required value={txItem} onChange={(e) => setTxItem(e.target.value)} placeholder="e.g., Boda, Lunch, Salary" className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                <datalist id="items-dl">{uniqueItems.map((i) => <option key={i} value={i} />)}</datalist>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-slate-400">Amount (KES)</label>
                  <input type="number" min="1" step="0.01" required value={txAmount} onChange={(e) => setTxAmount(e.target.value)} className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Tx Fee (Optional)</label>
                  <input type="number" min="0" step="0.01" value={txFee} onChange={(e) => setTxFee(e.target.value)} className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-slate-400">Category</label>
                  <select value={txCategory} onChange={(e) => setTxCategory(e.target.value)} className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm">
                    {(txType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-400">Date</label>
                  <input type="date" required value={txDate} onChange={(e) => setTxDate(e.target.value)} className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-sm" />
                </div>
              </div>
              <button type="submit" className="w-full bg-emerald-500 text-slate-950 font-semibold rounded-xl py-2.5 text-sm hover:bg-emerald-400">Save Transaction</button>
            </form>
            <div className="pt-3 border-t border-dashed border-slate-800 space-y-2">
              <label className="text-xs text-slate-400">Paste M-Pesa / Fuliza / Withdrawal SMS</label>
              <textarea rows={2} value={smsText} onChange={(e) => setSmsText(e.target.value)} placeholder="Confirmed. Ksh2,000.00 withdrawn... or Ksh350.00 paid to..." className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
              <button type="button" onClick={handleParseSms} className="w-full bg-slate-800 border border-slate-700 rounded-xl py-2 text-xs font-semibold hover:border-sky-500">Auto-Fill from SMS</button>
            </div>
          </div>

          <div className={`space-y-4 ${activeTab === "savings" ? "lg:col-span-12" : "lg:col-span-8"}`}>
            <div className="flex flex-wrap gap-2">
              {[
                ["insights", "Habits & Cuts"],
                ["savings", "365 Savings"],
                ["transfers_debt_goals", "Transfers · Fuliza · Goals"],
                ["transactions", "History"],
                ["recurring", "Recurring"],
                ["budgets", "Budgets"],
              ].map(([key, label]) => (
                <button key={key} onClick={() => setActiveTab(key as Tab)} className={`px-3.5 py-2 rounded-xl text-xs font-semibold border ${activeTab === key ? "bg-sky-500/15 border-sky-500 text-sky-300" : "bg-slate-900 border-slate-800 text-slate-400"}`}>
                  {label}
                </button>
              ))}
            </div>

            {activeTab === "insights" && (
              <div className="space-y-4">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <div className="flex justify-between items-center">
                    <h2 className="font-semibold">What to Reduce (Smart Suggestions)</h2>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 font-semibold">Save up to {fmtKES(analysis.potentialMonthlySavings)}/mo</span>
                  </div>
                  {analysis.suggestions.length === 0 ? (
                    <p className="text-sm text-slate-400">Log repeated items or set budgets to unlock personalized cut suggestions.</p>
                  ) : (
                    analysis.suggestions.map((s, idx) => (
                      <div key={idx} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold">{s.title}</p>
                          <p className="text-xs text-slate-400 mt-0.5">{s.detail}</p>
                        </div>
                        <span className="text-sm font-bold text-emerald-400 whitespace-nowrap">+{fmtKES(s.saveAmt)}</span>
                      </div>
                    ))
                  )}
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h2 className="font-semibold">Repeated Items This Month (2+ buys)</h2>
                  {analysis.repeatedItems.length === 0 ? (
                    <p className="text-sm text-slate-400">No repeated items logged this month yet.</p>
                  ) : (
                    analysis.repeatedItems.map((item) => (
                      <div key={item.displayName} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center">
                        <div>
                          <p className="text-sm font-semibold">{item.displayName} <span className="text-xs px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 ml-1">{item.count}x</span></p>
                          <p className="text-xs text-slate-400 mt-0.5">{item.category} · Avg {fmtKES(item.total / item.count)}</p>
                        </div>
                        <span className="text-sm font-bold text-rose-400">{fmtKES(item.total)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === "transfers_debt_goals" && (
              <div className="space-y-4">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h2 className="font-semibold">M-Pesa ↔ Cash Transfer (Agent / ATM)</h2>
                  <form onSubmit={addTransfer} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    <select value={trFrom} onChange={(e) => setTrFrom(e.target.value as Wallet)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs">
                      <option value="mpesa">M-Pesa → Cash</option>
                      <option value="cash">Cash → M-Pesa</option>
                    </select>
                    <input type="number" min="1" required placeholder="Amount" value={trAmount} onChange={(e) => setTrAmount(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="number" min="0" placeholder="Fee (KES)" value={trFee} onChange={(e) => setTrFee(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="date" value={trDate} onChange={(e) => setTrDate(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs" />
                    <button type="submit" className="bg-emerald-500 text-slate-950 font-semibold rounded-xl py-2 text-xs">Transfer</button>
                  </form>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h2 className="font-semibold">Fuliza & Mobile Loans</h2>
                  <form onSubmit={addLoan} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                    <input placeholder="Lender (e.g. Fuliza)" required value={loanLender} onChange={(e) => setLoanLender(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="number" min="1" required placeholder="Principal" value={loanPrincipal} onChange={(e) => setLoanPrincipal(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="number" min="0" placeholder="Fees/Interest" value={loanFees} onChange={(e) => setLoanFees(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="date" value={loanDue} onChange={(e) => setLoanDue(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs" />
                    <button type="submit" className="bg-amber-400 text-slate-950 font-semibold rounded-xl py-2 text-xs">Add Loan</button>
                  </form>
                  <div className="space-y-2">
                    {loans.map((l) => {
                      const total = Number(l.principal) + Number(l.fees);
                      const rem = Math.max(0, total - Number(l.repaid));
                      return (
                        <div key={l.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center">
                          <div>
                            <p className="text-sm font-semibold">{l.lender} <span className={`text-xs ml-1 ${l.status === "paid" ? "text-emerald-400" : "text-amber-400"}`}>({l.status})</span></p>
                            <p className="text-xs text-slate-400">Remaining: {fmtKES(rem)} of {fmtKES(total)} {l.due_date ? `· Due ${l.due_date}` : ""}</p>
                          </div>
                          {l.status === "active" && <button onClick={() => repayLoan(l)} className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-semibold">Repay</button>}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h2 className="font-semibold">Savings Goals</h2>
                  <form onSubmit={addGoal} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input placeholder="Goal (e.g. Emergency Fund)" required value={goalName} onChange={(e) => setGoalName(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="number" min="1" required placeholder="Target (KES)" value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                    <input type="date" value={goalDate} onChange={(e) => setGoalDate(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs" />
                    <button type="submit" className="bg-sky-400 text-slate-950 font-semibold rounded-xl py-2 text-xs">Add Goal</button>
                  </form>
                  <div className="space-y-2">
                    {goals.map((g) => {
                      const pct = Math.min(100, Math.round((Number(g.saved_amount) / Number(g.target_amount)) * 100));
                      return (
                        <div key={g.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
                          <div className="flex justify-between items-center">
                            <div>
                              <p className="text-sm font-semibold">{g.name}</p>
                              <p className="text-xs text-slate-400">{fmtKES(g.saved_amount)} / {fmtKES(g.target_amount)} ({pct}%){g.target_date ? ` · Target ${g.target_date}` : ""}</p>
                            </div>
                            <button onClick={() => contributeGoal(g)} className="px-3 py-1.5 rounded-lg bg-sky-500/20 text-sky-300 text-xs font-semibold">+ Contribute</button>
                          </div>
                          <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden"><div className="h-full bg-sky-400" style={{ width: `${pct}%` }} /></div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "transactions" && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <h2 className="font-semibold">Transaction History</h2>
                  <div className="flex gap-2">
                    <select value={filterWallet} onChange={(e) => setFilterWallet(e.target.value as "all" | Wallet)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs">
                      <option value="all">All Wallets</option>
                      <option value="mpesa">M-Pesa</option>
                      <option value="cash">Cash</option>
                    </select>
                    <select value={filterType} onChange={(e) => setFilterType(e.target.value as "all" | TxType)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs">
                      <option value="all">All Types</option>
                      <option value="expense">Expenses</option>
                      <option value="income">Income</option>
                      <option value="transfer">Transfers</option>
                      <option value="goal_contribution">Goal Deposits</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-2">
                  {filteredTxs.map((t) => (
                    <div key={t.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center">
                      <div>
                        <p className="text-sm font-semibold">{t.item}</p>
                        <p className="text-xs text-slate-400">{t.tx_date} · {t.wallet.toUpperCase()}{t.to_wallet ? ` → ${t.to_wallet.toUpperCase()}` : ""} · {t.category}{Number(t.fee) > 0 ? ` · Fee ${fmtKES(t.fee)}` : ""}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`text-sm font-bold ${t.type === "income" ? "text-emerald-400" : t.type === "transfer" || t.type === "goal_contribution" ? "text-sky-400" : "text-rose-400"}`}>
                          {t.type === "income" ? "+" : t.type === "expense" ? "-" : ""}{fmtKES(t.amount)}
                        </span>
                        <button onClick={() => deleteTx(t.id)} className="text-xs text-rose-400 hover:text-rose-300">✕</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "recurring" && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
                <h2 className="font-semibold">Recurring Expenses & Income</h2>
                <form onSubmit={addRecurring} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input placeholder="Name (Rent, KPLC, Wi-Fi)" required value={recName} onChange={(e) => setRecName(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                  <input type="number" min="1" required placeholder="Amount" value={recAmount} onChange={(e) => setRecAmount(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs" />
                  <select value={recType} onChange={(e) => { const val = e.target.value as "expense" | "income"; setRecType(val); setRecCategory(val === "income" ? INCOME_CATEGORIES[0] : EXPENSE_CATEGORIES[0]); }} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs">
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                  </select>
                  <select value={recWallet} onChange={(e) => setRecWallet(e.target.value as Wallet)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs">
                    <option value="mpesa">M-Pesa</option>
                    <option value="cash">Cash</option>
                  </select>
                  <select value={recCategory} onChange={(e) => setRecCategory(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs">
                    {(recType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select value={recFreq} onChange={(e) => setRecFreq(e.target.value as Frequency)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs">
                    <option value="monthly">Monthly</option>
                    <option value="weekly">Weekly</option>
                    <option value="daily">Daily</option>
                  </select>
                  <input type="date" value={recDue} onChange={(e) => setRecDue(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs" />
                  <button type="submit" className="sm:col-span-2 bg-emerald-500 text-slate-950 font-semibold rounded-xl py-2 text-xs">Add Recurring Rule</button>
                </form>
                <div className="space-y-2">
                  {recurring.map((r) => (
                    <div key={r.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center">
                      <div>
                        <p className="text-sm font-semibold">{r.name} <span className="text-xs text-sky-400">({r.frequency})</span></p>
                        <p className="text-xs text-slate-400">{r.wallet.toUpperCase()} · {r.category} · Next due: {r.next_due_date}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold">{fmtKES(r.amount)}</span>
                        <button onClick={() => toggleRec(r)} className="px-2 py-1 rounded bg-slate-800 text-xs">{r.active ? "Pause" : "Resume"}</button>
                        <button onClick={() => deleteRec(r.id)} className="text-xs text-rose-400">✕</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "budgets" && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
                <h2 className="font-semibold">Monthly Budgets</h2>
                <form onSubmit={saveBudgets} className="space-y-3">
                  <div>
                    <label className="text-xs text-slate-400">Overall Monthly Budget (KES)</label>
                    <input type="number" min="0" value={overallBudget} onChange={(e) => setOverallBudget(Number(e.target.value))} className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {EXPENSE_CATEGORIES.map((cat) => {
                      const spent = analysis.byCategory[cat] || 0;
                      const limit = categoryBudgets[cat] || 0;
                      const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
                      return (
                        <div key={cat} className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                          <div className="flex justify-between text-xs">
                            <span className="font-medium">{cat}</span>
                            <span className="text-slate-400">{fmtKES(spent)} / {fmtKES(limit)}</span>
                          </div>
                          <input type="number" min="0" value={limit} onChange={(e) => setCategoryBudgets({ ...categoryBudgets, [cat]: Number(e.target.value) })} className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs" />
                          <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                            <div className={`h-full ${limit > 0 && spent > limit ? "bg-rose-500" : pct >= 85 ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <button type="submit" className="bg-emerald-500 text-slate-950 font-semibold rounded-xl px-4 py-2 text-sm">Save Cloud Budgets</button>
                </form>
              </div>
            )}

            {activeTab === "savings" && <SavingsTracker userId={user.id} />}
          </div>
        </div>
      </div>
    </div>
  );
}