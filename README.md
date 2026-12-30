# mini-oracle

Property-based testing, model-based sequence testing with shrinking, and
a mutation score in one dependency-free TypeScript file (`src/oracle.ts`, 367 lines).

Companion code for the article *"AI Writes 75% of Your Code Now. Who Tests the Tests? I Built a
367-Line Oracle to Catch What Green Suites Miss"*.

## The experiment

`src/finance.ts` is a small money module (installments, deposits,
withdrawals, transfers, fees — integer cents only). `src/mutants.ts`
holds 8 deliberately broken variants: rounding each installment so the
sum drifts, dropping remainder cents, an off-by-one withdrawal, a
transfer that credits before checking funds, a floored fee, a fee
applied twice above a threshold, a self-transfer that mints money, and a
remainder added twice.

Two suites run against all of them (`src/suites.ts`):

- **Example suite** — hand-written happy-path cases. Mutation score: **0/8 killed**.
- **Oracle suite** — mathematical laws over generated inputs
  ("installments sum to total and stay balanced within 1 cent", "fee
  stays within half a cent of the exact rate", "transfers conserve money
  and failed transfers change nothing") plus random command sequences
  checked for atomicity and conservation. Mutation score: **8/8 killed**.

Failures shrink to a minimal counterexample: the rounding bug is
reported as `{ total: 1, n: 2 }`, shrunk from `{ total: 448291, n: 41 }`.

## Run it

Zero dependencies, Node 22.18+ (native TypeScript stripping):

```bash
npm run demo   # the full experiment, ~0.5s
npm test       # 6 tests, including sequence shrinking and both mutation scores
```

## Honest limits

The mutants are explicit variants, not an AST mutation engine like
Stryker; the generators are small (int, cents, records, commands); and
the example suite represents a typical happy-path suite, not the best
possible one. The point is the mechanism: laws + shrinking + a mutation
score tell you whether green actually means anything.
