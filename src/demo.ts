import { forAll, record, cents, int, mutationScore, formatProperty, formatMutation } from "./oracle.ts";
import { correct, mutants } from "./mutants.ts";
import { exampleSuite, oracleSuite } from "./suites.ts";

console.log("1. The example-based suite, against correct code and every mutant:");
console.log(`   correct implementation: ${exampleSuite(correct) ? "PASS" : "FAIL"}`);
for (const m of mutants) {
  console.log(`   mutant "${m.name}": ${exampleSuite(m.subject) ? "PASS (bug shipped)" : "FAIL"}`);
}

console.log("\n2. One law, checked 1,000 ways, against the rounding mutant:");
const result = forAll(
  "installments sum to the total",
  record({ total: cents(1_000_000), n: int(1, 48) }),
  ({ total, n }) =>
    mutants[0].subject.splitInstallments(total, n).reduce((a, b) => a + b, 0) === total,
  { runs: 1000, seed: 42 },
);
console.log(formatProperty(result));

console.log("\n3. Mutation scores — how many planted bugs each suite catches:");
console.log("Example suite:");
console.log(formatMutation(mutationScore(mutants, exampleSuite)));
console.log("Oracle suite (laws + sequences):");
console.log(formatMutation(mutationScore(mutants, oracleSuite)));
