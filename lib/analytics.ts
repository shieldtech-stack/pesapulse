import { EXPENSE_CATEGORIES, Loan, RecurringRule, SavingsGoal, Transaction } from "./types";

export function todayISO(): string {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

export function addDaysISO(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonthsISO(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0);
  return d.toISOString().slice(0, 10);
}

export function fmtKES(val: number): string {
  return `KES ${Math.round(val || 0).toLocaleString("en-KE")}`;
}

export type ParsedSms =
  | {
      kind: "transaction";
      type: "income" | "expense" | "transfer";
      wallet: "mpesa";
      toWallet?: "cash";
      amount: number;
      fee: number;
      item: string;
      category: string;
    }
  | {
      kind: "loan";
      lender: string;
      principal: number;
      fees: number;
    };

export function parseMpesaSms(text: string): ParsedSms | null {
  const clean = text.trim();
  if (!clean) return null;

  const feeMatch = clean.match(/(?:transaction cost|access fee(?: charged)?),?\s*Ksh\s*([\d,]+(?:\.\d{1,2})?)/i);
  const fee = feeMatch ? parseFloat(feeMatch[1].replace(/,/g, "")) : 0;

  if (/fuliza/i.test(clean)) {
    const fulizaAmtMatch = clean.match(/(?:amount is|used fuliza m-pesa|fuliza.*?)\s*Ksh\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (fulizaAmtMatch) {
      return {
        kind: "loan",
        lender: "Fuliza M-Pesa",
        principal: parseFloat(fulizaAmtMatch[1].replace(/,/g, "")),
        fees: fee,
      };
    }
  }

  const amtMatch = clean.match(/Ksh\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amount = parseFloat(amtMatch[1].replace(/,/g, ""));

  if (/withdraw\s+ksh/i.test(clean)) {
    const agentMatch = clean.match(/from\s+([A-Za-z0-9\s.'-]+?)(?:\s+on|\s+New|$)/i);
    return {
      kind: "transaction",
      type: "transfer",
      wallet: "mpesa",
      toWallet: "cash",
      amount,
      fee,
      item: agentMatch ? `Withdraw: ${agentMatch[1].trim()}` : "Agent Withdrawal",
      category: "M-Pesa / Bank Fees",
    };
  }

  if (/you have received/i.test(clean)) {
    const fromMatch = clean.match(/from\s+([A-Za-z0-9\s.'-]+?)(?:\s+0\d{8,9}|\s+on\s+\d|$)/i);
    return {
      kind: "transaction",
      type: "income",
      wallet: "mpesa",
      amount,
      fee: 0,
      item: fromMatch ? fromMatch[1].trim() : "M-Pesa Received",
      category: "Business / Hustle",
    };
  }

  if (/bought.*airtime/i.test(clean)) {
    return {
      kind: "transaction",
      type: "expense",
      wallet: "mpesa",
      amount,
      fee,
      item: "Airtime",
      category: "Airtime & Data",
    };
  }

  const toMatch = clean.match(/(?:paid to|sent to)\s+([A-Za-z0-9\s.&'-]+?)(?:\s+0\d{8,9}|\s+for account|\s+on\s+\d|\.|$)/i);
  return {
    kind: "transaction",
    type: "expense",
    wallet: "mpesa",
    amount,
    fee,
    item: toMatch ? toMatch[1].trim() : "M-Pesa Payment",
    category: "Other",
  };
}

export function computeBalances(transactions: Transaction[]) {
  let mpesaIn = 0, mpesaOut = 0, cashIn = 0, cashOut = 0;

  for (const t of transactions) {
    const amt = Number(t.amount);
    const fee = Number(t.fee || 0);

    if (t.type === "income") {
      if (t.wallet === "mpesa") mpesaIn += amt;
      else cashIn += amt;
    } else if (t.type === "expense" || t.type === "goal_contribution") {
      if (t.wallet === "mpesa") mpesaOut += amt + fee;
      else cashOut += amt + fee;
    } else if (t.type === "transfer") {
      if (t.wallet === "mpesa") mpesaOut += amt + fee;
      else cashOut += amt + fee;

      if (t.to_wallet === "mpesa") mpesaIn += amt;
      else if (t.to_wallet === "cash") cashIn += amt;
    }
  }

  return {
    mpesaBalance: mpesaIn - mpesaOut,
    cashBalance: cashIn - cashOut,
  };
}

export function analyzeInsights(params: {
  today: string;
  transactions: Transaction[];
  recurring: RecurringRule[];
  overallBudget: number;
  categoryBudgets: Record<string, number>;
  loans: Loan[];
  goals: SavingsGoal[];
}) {
  const { today, transactions, recurring, overallBudget, categoryBudgets, loans, goals } = params;
  const monthPrefix = today.slice(0, 7);
  const monthTxs = transactions.filter((t) => t.tx_date.startsWith(monthPrefix));

  let totalExpense = 0;
  let totalIncome = 0;
  let totalSavedThisMonth = 0;

  const byCategory: Record<string, number> = {};
  EXPENSE_CATEGORIES.forEach((c) => (byCategory[c] = 0));

  const itemMap: Record<
    string,
    { displayName: string; count: number; total: number; category: string; wallets: Set<string> }
  > = {};

  for (const t of monthTxs) {
    const amt = Number(t.amount);
    const fee = Number(t.fee || 0);

    if (t.type === "income") {
      totalIncome += amt;
    } else if (t.type === "goal_contribution") {
      totalSavedThisMonth += amt;
    } else if (t.type === "transfer") {
      if (fee > 0) {
        totalExpense += fee;
        byCategory["M-Pesa / Bank Fees"] = (byCategory["M-Pesa / Bank Fees"] || 0) + fee;
      }
    } else if (t.type === "expense") {
      totalExpense += amt + fee;
      byCategory[t.category] = (byCategory[t.category] || 0) + amt;
      if (fee > 0) {
        byCategory["M-Pesa / Bank Fees"] = (byCategory["M-Pesa / Bank Fees"] || 0) + fee;
      }

      const key = t.item.trim().toLowerCase();
      if (!itemMap[key]) {
        itemMap[key] = {
          displayName: t.item.trim(),
          count: 0,
          total: 0,
          category: t.category,
          wallets: new Set(),
        };
      }
      itemMap[key].count += 1;
      itemMap[key].total += amt;
      itemMap[key].wallets.add(t.wallet);
    }
  }

  const repeatedItems = Object.values(itemMap)
    .filter((x) => x.count >= 2)
    .sort((a, b) => b.total - a.total);

  const alerts: { level: "danger" | "warn" | "good"; msg: string }[] = [];
  const [yearNum, monthNum, day] = today.split("-").map(Number);
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const progress = day / daysInMonth;

  if (overallBudget > 0) {
    const usedRatio = totalExpense / overallBudget;
    const projected = Math.round((totalExpense / Math.max(1, day)) * daysInMonth);
    if (totalExpense > overallBudget) {
      alerts.push({
        level: "danger",
        msg: `Over monthly budget by ${fmtKES(totalExpense - overallBudget)} (${fmtKES(totalExpense)} / ${fmtKES(overallBudget)}).`,
      });
    } else if (usedRatio > progress + 0.12 && day >= 3) {
      alerts.push({
        level: "warn",
        msg: `Pace alert: ${Math.round(usedRatio * 100)}% of budget used with ${daysInMonth - day} days left. Projected spend: ${fmtKES(projected)}.`,
      });
    } else if (totalExpense > 0) {
      alerts.push({
        level: "good",
        msg: `On track: ${Math.round(usedRatio * 100)}% of your ${fmtKES(overallBudget)} budget used (Day ${day}/${daysInMonth}).`,
      });
    }
  }

  if (totalIncome > 0 && totalExpense > totalIncome) {
    alerts.push({
      level: "danger",
      msg: `Cashflow deficit: Expenses (${fmtKES(totalExpense)}) exceed income (${fmtKES(totalIncome)}) by ${fmtKES(totalExpense - totalIncome)}.`,
    });
  }

  const activeLoans = loans.filter((l) => l.status === "active");
  const totalDebt = activeLoans.reduce(
    (s, l) => s + Math.max(0, Number(l.principal) + Number(l.fees) - Number(l.repaid)),
    0
  );
  const soonDate = addDaysISO(today, 3);

  activeLoans.forEach((l) => {
    const bal = Math.max(0, Number(l.principal) + Number(l.fees) - Number(l.repaid));
    if (bal <= 0) return;
    if (l.due_date && l.due_date < today) {
      alerts.push({ level: "danger", msg: `Overdue Loan: ${l.lender} balance of ${fmtKES(bal)} was due on ${l.due_date}.` });
    } else if (l.due_date && l.due_date <= soonDate) {
      alerts.push({ level: "warn", msg: `Loan Due Soon: ${l.lender} (${fmtKES(bal)}) due on ${l.due_date}.` });
    }
  });

  for (const cat of EXPENSE_CATEGORIES) {
    const spent = byCategory[cat] || 0;
    const limit = categoryBudgets[cat] || 0;
    if (limit > 0 && spent > limit) {
      alerts.push({ level: "danger", msg: `${cat} is over limit by ${fmtKES(spent - limit)} (${fmtKES(spent)} / ${fmtKES(limit)}).` });
    } else if (limit > 0 && spent >= limit * 0.85) {
      alerts.push({ level: "warn", msg: `${cat} reached ${Math.round((spent / limit) * 100)}% of its limit.` });
    }
  }

  const suggestions: { title: string; detail: string; saveAmt: number }[] = [];
  let potentialMonthlySavings = 0;
  const essentialCats = new Set(["Rent & Housing", "Bills & Utilities", "Health", "Loan / Fuliza Repayment"]);
  const topGoal = goals.find((g) => Number(g.saved_amount) < Number(g.target_amount));

  for (const item of repeatedItems) {
    if (item.count >= 3 && !essentialCats.has(item.category)) {
      const cutPct = item.count >= 8 ? 0.4 : 0.3;
      const saveAmt = Math.round(item.total * cutPct);
      if (saveAmt >= 100) {
        potentialMonthlySavings += saveAmt;
        const targetCount = Math.max(1, Math.round(item.count * (1 - cutPct)));
        const goalNote = topGoal
          ? ` Redirect this to "${topGoal.name}".`
          : totalDebt > 0
          ? ` Use this to clear your ${fmtKES(totalDebt)} active debt.`
          : "";
        suggestions.push({
          title: `Trim "${item.displayName}" frequency`,
          detail: `Bought ${item.count}x this month (${fmtKES(item.total)}). Reducing from ${item.count}x to ${targetCount}x saves ~${fmtKES(saveAmt)}/mo.${goalNote}`,
          saveAmt,
        });
      }
    }
  }

  if ((byCategory["M-Pesa / Bank Fees"] || 0) >= 300) {
    const feeTotal = byCategory["M-Pesa / Bank Fees"];
    suggestions.push({
      title: "Reduce frequent small withdrawals/transfers",
      detail: `You spent ${fmtKES(feeTotal)} on transaction fees this month. Batching withdrawals can cut this in half.`,
      saveAmt: Math.round(feeTotal * 0.5),
    });
  }

  if (totalExpense > overallBudget || totalDebt > 0) {
    recurring
      .filter((r) => r.active && r.type === "expense" && !essentialCats.has(r.category))
      .forEach((r) => {
        const monthlyEq =
          r.frequency === "daily" ? r.amount * 30 : r.frequency === "weekly" ? r.amount * 4.3 : r.amount;
        suggestions.push({
          title: `Pause recurring "${r.name}"`,
          detail: `Costs ~${fmtKES(monthlyEq)}/mo (${r.category}). Pausing frees up cash for ${totalDebt > 0 ? "debt clearance" : "your budget"}.`,
          saveAmt: Math.round(monthlyEq),
        });
      });
  }

  return {
    totalExpense,
    totalIncome,
    totalSavedThisMonth,
    totalDebt,
    byCategory,
    repeatedItems,
    alerts,
    suggestions,
    potentialMonthlySavings,
  };
}