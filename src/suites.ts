// Two suites over the same subject, so the demo can score both
// against the same mutants:
//
//   exampleSuite — concrete happy-path cases with expected values.
//   oracleSuite  — laws checked over generated inputs and sequences.
//
// Both return true when everything passes.

import type { FinanceSubject } from "./mutants.ts";
import { forAll, checkSequences, record, cents, int, type Command } from "./oracle.ts";

function eq(actual: unknown, expected: unknown): boolean {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

export function exampleSuite(s: FinanceSubject): boolean {
  const checks: boolean[] = [
    eq(s.splitInstallments(900, 3), [300, 300, 300]),
    eq(s.splitInstallments(1000, 4), [250, 250, 250, 250]),
    eq(s.splitInstallments(100, 1), [100]),
    eq(s.splitInstallments(0, 3), [0, 0, 0]),
    s.applyFee(10_000, 250) === 9_750, // 2.5% of 100.00
    s.applyFee(5_000, 0) === 5_000,
    s.applyFee(0, 500) === 0,
  ];

  const a = { id: "a", balanceCents: 1_000 };
  const b = { id: "b", balanceCents: 500 };
  s.transfer(a, b, 300);
  checks.push(a.balanceCents === 700, b.balanceCents === 800);

  const c = { id: "c", balanceCents: 200 };
  checks.push(s.withdraw(c, 200) === 0);

  let threw = false;
  try {
    s.withdraw({ id: "d", balanceCents: 100 }, 500);
  } catch {
    threw = true;
  }
  checks.push(threw);

  return checks.every(Boolean);
}

export function oracleSuite(s: FinanceSubject): boolean {
  const splitLaw = forAll(
    "installments sum to total, stay balanced within 1 cent, and never go negative",
    record({ total: cents(1_000_000), n: int(1, 48) }),
    ({ total, n }) => {
      const parts = s.splitInstallments(total, n);
      return (
        parts.length === n &&
        parts.every((p) => p >= 0) &&
        Math.max(...parts) - Math.min(...parts) <= 1 &&
        parts.reduce((sum, p) => sum + p, 0) === total
      );
    },
    { runs: 1000, seed: 42 },
  );
  if (!splitLaw.passed) return false;

  const feeLaw = forAll(
    "fee stays within bounds and within half a cent of the exact rate",
    record({ amount: cents(1_000_000), bps: int(0, 10_000) }),
    ({ amount, bps }) => {
      const after = s.applyFee(amount, bps);
      if (after < 0 || after > amount) return false;
      if (bps === 0 && after !== amount) return false;
      if (bps === 10_000 && after !== 0) return false;
      const fee = amount - after;
      // Mathematical definition of nearest-cent rounding:
      // |fee - (amount * bps) / 10_000| <= 0.5, scaled to integer math.
      return Math.abs(fee * 10_000 - amount * bps) <= 5_000;
    },
    { runs: 1000, seed: 7 },
  );
  if (!feeLaw.passed) return false;

  const withdrawLaw = forAll(
    "withdraw succeeds iff funds cover it, balance never negative",
    record({ balance: cents(100_000), delta: int(-5, 5) }),
    ({ balance, delta }) => {
      const amount = balance + delta;
      if (amount <= 0) return true;
      const account = { id: "w", balanceCents: balance };
      try {
        const after = s.withdraw(account, amount);
        return delta <= 0 && after === balance - amount && after >= 0;
      } catch {
        return delta > 0 && account.balanceCents === balance;
      }
    },
    { runs: 1000, seed: 13 },
  );
  if (!withdrawLaw.passed) return false;

  const transferLaw = forAll(
    "transfer conserves money; a failed transfer changes nothing",
    record({ from: cents(100_000), to: cents(100_000), amount: cents(100_000) }),
    ({ from, to, amount }) => {
      if (amount <= 0) return true;
      const a = { id: "a", balanceCents: from };
      const b = { id: "b", balanceCents: to };
      try {
        s.transfer(a, b, amount);
        return (
          amount <= from &&
          a.balanceCents === from - amount &&
          b.balanceCents === to + amount
        );
      } catch {
        return amount > from && a.balanceCents === from && b.balanceCents === to;
      }
    },
    { runs: 1000, seed: 17 },
  );
  if (!transferLaw.passed) return false;

  const sequences = checkSequences(
    3,
    (balances, cmd: Command) => {
      const accounts = balances.map((balanceCents, i) => ({ id: String(i), balanceCents }));
      try {
        if (cmd.kind === "deposit") {
          s.deposit(accounts[cmd.account], cmd.amountCents);
        } else if (cmd.kind === "withdraw") {
          s.withdraw(accounts[cmd.account], cmd.amountCents);
        } else {
          s.transfer(accounts[cmd.account], accounts[cmd.other], cmd.amountCents);
        }
      } finally {
        for (let i = 0; i < accounts.length; i++) {
          balances[i] = accounts[i].balanceCents;
        }
      }
    },
    // Conservation: what's in the accounts is what went in minus
    // what came out. Transfers move money; they never mint it.
    (balances, deposited, withdrawn) =>
      balances.reduce((sum, b) => sum + b, 0) === deposited - withdrawn,
    { runs: 200, seed: 99 },
  );
  return sequences.passed;
}
