// Deliberately broken variants of finance.ts — plausible bugs that ship
// under happy-path testing. Each one passes `exampleSuite` in src/suites.ts.
// The demo measures whether the oracle's laws catch them.

import type { Account } from "./finance.ts";
import { splitInstallments, deposit, withdraw, transfer, applyFee } from "./finance.ts";

export interface FinanceSubject {
  splitInstallments: (totalCents: number, n: number) => number[];
  deposit: (account: Account, amountCents: number) => number;
  withdraw: (account: Account, amountCents: number) => number;
  transfer: (from: Account, to: Account, amountCents: number) => void;
  applyFee: (amountCents: number, feeBasisPoints: number) => number;
}

export const correct: FinanceSubject = {
  splitInstallments,
  deposit,
  withdraw,
  transfer,
  applyFee,
};

function variant(overrides: Partial<FinanceSubject>): FinanceSubject {
  return { ...correct, ...overrides };
}

export const mutants: { name: string; subject: FinanceSubject }[] = [
  {
    // Round each installment independently: the sum drifts from the total.
    name: "split rounds each installment (sum != total)",
    subject: variant({
      splitInstallments: (total, n) =>
        Array.from({ length: n }, () => Math.round(total / n)),
    }),
  },
  {
    // Remainder cents quietly vanish.
    name: "split drops the remainder cents",
    subject: variant({
      splitInstallments: (total, n) =>
        Array.from({ length: n }, () => Math.floor(total / n)),
    }),
  },
  {
    // Off by one: allows withdrawing one cent more than the balance.
    name: "withdraw allows balance + 1 cent (off-by-one)",
    subject: variant({
      withdraw(account, amountCents) {
        if (amountCents <= 0) throw new Error("withdraw amount must be positive");
        if (amountCents > account.balanceCents + 1) throw new Error("insufficient funds");
        account.balanceCents -= amountCents;
        return account.balanceCents;
      },
    }),
  },
  {
    // Credits the destination before checking funds: a failed
    // transfer leaves money created out of thin air.
    name: "transfer credits before checking funds (creates money)",
    subject: variant({
      transfer(from, to, amountCents) {
        if (amountCents <= 0) throw new Error("transfer amount must be positive");
        to.balanceCents += amountCents;
        if (amountCents > from.balanceCents) throw new Error("insufficient funds");
        from.balanceCents -= amountCents;
      },
    }),
  },
  {
    // Fee computed with floor instead of nearest cent: wrong by a cent
    // whenever the fractional part exceeds half a cent.
    name: "fee floors instead of rounding",
    subject: variant({
      applyFee: (amount, bps) => amount - Math.floor((amount * bps) / 10_000),
    }),
  },
  {
    // Fee applied twice above a threshold — a "tier" bug.
    name: "fee applied twice above 100_000 cents",
    subject: variant({
      applyFee(amount, bps) {
        const once = applyFee(amount, bps);
        return amount > 100_000 ? applyFee(once, bps) : once;
      },
    }),
  },
  {
    // Self-transfer mints money: debit and credit hit different
    // snapshots of the same account.
    name: "self-transfer creates money",
    subject: variant({
      transfer(from, to, amountCents) {
        if (amountCents <= 0) throw new Error("transfer amount must be positive");
        if (amountCents > from.balanceCents) throw new Error("insufficient funds");
        if (from === to) {
          const snapshot = from.balanceCents;
          from.balanceCents = snapshot - amountCents;
          to.balanceCents = snapshot + amountCents;
          return;
        }
        from.balanceCents -= amountCents;
        to.balanceCents += amountCents;
      },
    }),
  },
  {
    // Distributes the remainder across the first installments, then
    // accidentally adds the full remainder again to the last one.
    name: "split adds remainder twice",
    subject: variant({
      splitInstallments(total, n) {
        const parts = splitInstallments(total, n);
        parts[n - 1] += total - Math.floor(total / n) * n;
        return parts;
      },
    }),
  },
];
