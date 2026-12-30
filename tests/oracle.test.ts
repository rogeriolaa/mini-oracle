import { test } from "node:test";
import assert from "node:assert/strict";
import { forAll, checkSequences, record, cents, int, mutationScore, type Command } from "../src/oracle.ts";
import { correct, mutants, type FinanceSubject } from "../src/mutants.ts";
import { exampleSuite, oracleSuite } from "../src/suites.ts";

function runCommandsAgainst(s: FinanceSubject) {
  return checkSequences(
    3,
    (balances, cmd: Command) => {
      const accounts = balances.map((balanceCents, i) => ({ id: String(i), balanceCents }));
      try {
        if (cmd.kind === "deposit") s.deposit(accounts[cmd.account], cmd.amountCents);
        else if (cmd.kind === "withdraw") s.withdraw(accounts[cmd.account], cmd.amountCents);
        else s.transfer(accounts[cmd.account], accounts[cmd.other], cmd.amountCents);
      } finally {
        for (let i = 0; i < accounts.length; i++) balances[i] = accounts[i].balanceCents;
      }
    },
    (balances, deposited, withdrawn) =>
      balances.reduce((sum, b) => sum + b, 0) === deposited - withdrawn,
    { runs: 200, seed: 99 },
  );
}

test("example suite passes on the correct implementation", () => {
  assert.equal(exampleSuite(correct), true);
});

test("oracle suite passes on the correct implementation", () => {
  assert.equal(oracleSuite(correct), true);
});

test("the oracle catches the round-each-installment bug and shrinks it", () => {
  const buggy = mutants[0].subject;
  const result = forAll(
    "installments sum to the total",
    record({ total: cents(1_000_000), n: int(1, 48) }),
    ({ total, n }) =>
      buggy.splitInstallments(total, n).reduce((a, b) => a + b, 0) === total,
    { runs: 1000, seed: 42 },
  );
  assert.equal(result.passed, false);
  const { total, n } = result.counterexample!;
  assert.ok(total <= 10 && n <= 4, `counterexample too big: ${JSON.stringify(result.counterexample)}`);
  assert.notEqual(
    buggy.splitInstallments(total, n).reduce((a, b) => a + b, 0),
    total,
  );
});

test("same seed, same counterexample (deterministic)", () => {
  const run = () =>
    forAll(
      "installments sum to the total",
      record({ total: cents(1_000_000), n: int(1, 48) }),
      ({ total, n }) =>
        mutants[0].subject.splitInstallments(total, n).reduce((a, b) => a + b, 0) === total,
      { runs: 1000, seed: 42 },
    );
  assert.deepEqual(run().counterexample, run().counterexample);
});

test("sequence testing catches state-leaking failed transfers and self-transfers and shrinks them", () => {
  const creditBeforeCheck = runCommandsAgainst(mutants[3].subject);
  assert.equal(creditBeforeCheck.passed, false);
  assert.equal(creditBeforeCheck.failure!.sequence.length, 1);

  const selfTransfer = runCommandsAgainst(mutants[6].subject);
  assert.equal(selfTransfer.passed, false);
  assert.ok(selfTransfer.failure!.sequence.length <= 2);
});

test("mutation score: example suite vs oracle suite", () => {
  const examples = mutationScore(mutants, exampleSuite);
  const oracle = mutationScore(mutants, oracleSuite);
  assert.equal(examples.score, 0);
  assert.equal(oracle.score, 1);
});
