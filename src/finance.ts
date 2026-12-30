// A tiny financial module — the kind of code an AI assistant writes
// for you in one shot, and the kind where "looks right" is not enough.
// All money is integer cents. No floats near money, ever.

export interface Account {
  id: string;
  balanceCents: number;
}

/**
 * Split a total into `n` installments that sum back to the total,
 * exactly. The remainder cents go to the first installments.
 * splitInstallments(100, 3) -> [34, 33, 33]
 */
export function splitInstallments(totalCents: number, n: number): number[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error("totalCents must be a non-negative integer");
  }
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error("n must be a positive integer");
  }
  const base = Math.floor(totalCents / n);
  const remainder = totalCents - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < remainder ? 1 : 0));
}

/** Deposit. Returns the new balance. Amount must be positive. */
export function deposit(account: Account, amountCents: number): number {
  if (amountCents <= 0) throw new Error("deposit amount must be positive");
  account.balanceCents += amountCents;
  return account.balanceCents;
}

/** Withdraw. Refuses to overdraw — the balance never goes negative. */
export function withdraw(account: Account, amountCents: number): number {
  if (amountCents <= 0) throw new Error("withdraw amount must be positive");
  if (amountCents > account.balanceCents) throw new Error("insufficient funds");
  account.balanceCents -= amountCents;
  return account.balanceCents;
}

/**
 * Transfer between accounts. Money is conserved: the sum of both
 * balances is the same before and after, and a failed transfer
 * changes nothing.
 */
export function transfer(from: Account, to: Account, amountCents: number): void {
  if (amountCents <= 0) throw new Error("transfer amount must be positive");
  if (amountCents > from.balanceCents) throw new Error("insufficient funds");
  from.balanceCents -= amountCents;
  to.balanceCents += amountCents;
}

/** Apply a percentage fee, rounded to the nearest cent (half up). */
export function applyFee(amountCents: number, feeBasisPoints: number): number {
  if (amountCents < 0) throw new Error("amount must be non-negative");
  if (feeBasisPoints < 0 || feeBasisPoints > 10_000) {
    throw new Error("fee must be between 0 and 10000 basis points");
  }
  const fee = Math.floor((amountCents * feeBasisPoints + 5_000) / 10_000);
  return amountCents - fee;
}
