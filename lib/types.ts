export type Wallet = "mpesa" | "cash";
export type TxType = "income" | "expense" | "transfer" | "goal_contribution";
export type Frequency = "daily" | "weekly" | "monthly";

export interface Transaction {
  id: string;
  user_id: string;
  type: TxType;
  wallet: Wallet;
  to_wallet: Wallet | null;
  fee: number;
  item: string;
  amount: number;
  category: string;
  tx_date: string;
  recurring_id?: string | null;
}

export interface RecurringRule {
  id: string;
  user_id: string;
  name: string;
  amount: number;
  type: "income" | "expense";
  wallet: Wallet;
  category: string;
  frequency: Frequency;
  next_due_date: string;
  active: boolean;
}

export interface Loan {
  id: string;
  user_id: string;
  lender: string;
  principal: number;
  fees: number;
  repaid: number;
  due_date: string | null;
  status: "active" | "paid";
}

export interface SavingsGoal {
  id: string;
  user_id: string;
  name: string;
  target_amount: number;
  saved_amount: number;
  target_date: string | null;
}

export const EXPENSE_CATEGORIES = [
  "Food & Dining",
  "Transport & Boda",
  "Groceries & Home",
  "Bills & Utilities",
  "Rent & Housing",
  "Airtime & Data",
  "M-Pesa / Bank Fees",
  "Loan / Fuliza Repayment",
  "Entertainment & Leisure",
  "Shopping",
  "Health",
  "Other",
] as const;

export const INCOME_CATEGORIES = [
  "Salary / Wages",
  "Business / Hustle",
  "Freelance / Gig",
  "Gift / Support",
  "Refund / Other",
] as const;

export const DEFAULT_CATEGORY_BUDGETS: Record<string, number> = {
  "Food & Dining": 7000,
  "Transport & Boda": 4500,
  "Groceries & Home": 6000,
  "Bills & Utilities": 4000,
  "Rent & Housing": 10000,
  "Airtime & Data": 1500,
  "M-Pesa / Bank Fees": 500,
  "Loan / Fuliza Repayment": 3000,
  "Entertainment & Leisure": 2500,
  Shopping: 2500,
  Health: 2000,
  Other: 1500,
};