// mini-oracle: property-based testing, model-based sequence testing,
// and a mutation score — in one dependency-free file.

// --- Seeded randomness (deterministic across local runs and CI) ---

export type Rng = () => number; // returns [0, 1)

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Generators (produce values and shrink them toward simpler ones) ---

export interface Gen<T> {
  generate(rng: Rng): T;
  shrink(value: T): T[];
}

export function int(min: number, max: number): Gen<number> {
  return {
    generate(rng) {
      return min + Math.floor(rng() * (max - min + 1));
    },
    shrink(value) {
      if (value <= min) return [];
      const candidates = [min, Math.floor((min + value) / 2), value - 1];
      return [...new Set(candidates)].filter((c) => c >= min && c < value);
    },
  };
}

/** Money in cents, biased small: edge cases live near zero. */
export function cents(max: number = 1_000_000): Gen<number> {
  const base = int(0, max);
  const smallCap = Math.min(200, max + 1);
  return {
    generate(rng) {
      // Half the time, stay in the first 200 cents (capped by `max`)
      // where rounding and remainder bugs actually hide.
      return rng() < 0.5 ? Math.floor(rng() * smallCap) : base.generate(rng);
    },
    shrink: base.shrink,
  };
}

export function record<T extends Record<string, unknown>>(
  shape: { [K in keyof T]: Gen<T[K]> },
): Gen<T> {
  const keys = Object.keys(shape) as (keyof T)[];
  return {
    generate(rng) {
      const out = {} as T;
      for (const key of keys) out[key] = shape[key].generate(rng);
      return out;
    },
    shrink(value) {
      return keys.flatMap((key) =>
        shape[key].shrink(value[key]).map((s) => ({ ...value, [key]: s })),
      );
    },
  };
}

// --- Property runner ---

export interface PropertyResult<T> {
  name: string;
  passed: boolean;
  runs: number;
  seed: number;
  counterexample?: T;
  shrunkFrom?: T;
  shrinkSteps?: number;
  error?: string;
}

export interface PropertyOptions {
  runs?: number;
  seed?: number;
}

function fails<T>(property: (value: T) => boolean, value: T): string | null {
  try {
    return property(value) ? null : "property returned false";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Check a law over generated inputs and greedily shrink any counterexample. */
export function forAll<T>(
  name: string,
  gen: Gen<T>,
  property: (value: T) => boolean,
  options: PropertyOptions = {},
): PropertyResult<T> {
  const runs = options.runs ?? 1000;
  const seed = options.seed ?? 42;
  const rng = mulberry32(seed);

  for (let run = 1; run <= runs; run++) {
    const value = gen.generate(rng);
    const error = fails(property, value);
    if (error === null) continue;

    let current = value;
    let currentError = error;
    let steps = 0;
    let improved = true;
    while (improved) {
      improved = false;
      for (const candidate of gen.shrink(current)) {
        const candidateError = fails(property, candidate);
        if (candidateError !== null) {
          current = candidate;
          currentError = candidateError;
          steps++;
          improved = true;
          break;
        }
      }
    }
    return {
      name,
      passed: false,
      runs: run,
      seed,
      counterexample: current,
      shrunkFrom: value,
      shrinkSteps: steps,
      error: currentError,
    };
  }
  return { name, passed: true, runs, seed };
}

// --- Model-based sequence testing (with shrinking) ---

export interface Command {
  kind: "deposit" | "withdraw" | "transfer";
  account: number;
  other: number;
  amountCents: number;
}

export function commandGen(accountCount: number): Gen<Command> {
  const kinds: Command["kind"][] = ["deposit", "withdraw", "transfer"];
  return {
    generate(rng) {
      return {
        kind: kinds[Math.floor(rng() * kinds.length)],
        account: Math.floor(rng() * accountCount),
        other: Math.floor(rng() * accountCount),
        amountCents: cents(50_000).generate(rng),
      };
    },
    shrink(cmd) {
      return int(0, cmd.amountCents)
        .shrink(cmd.amountCents)
        .map((amountCents) => ({ ...cmd, amountCents }));
    },
  };
}

export interface SequenceResult {
  passed: boolean;
  sequences: number;
  commandsRun: number;
  seed: number;
  failure?: {
    sequence: Command[];
    shrunkFrom: Command[];
    shrinkSteps: number;
    step: number;
    reason: string;
  };
}

function runSequence(
  accountCount: number,
  sequence: Command[],
  apply: (balances: number[], cmd: Command) => void,
  invariant: (balances: number[], totalDeposited: number, totalWithdrawn: number) => boolean,
): { step: number; reason: string } | null {
  const balances = Array.from({ length: accountCount }, () => 0);
  let deposited = 0;
  let withdrawn = 0;

  for (let step = 0; step < sequence.length; step++) {
    const cmd = sequence[step];
    const before = [...balances];
    let accepted = false;
    try {
      apply(balances, cmd);
      accepted = true;
      if (cmd.kind === "deposit") deposited += cmd.amountCents;
      if (cmd.kind === "withdraw") withdrawn += cmd.amountCents;
    } catch {
      // Do not restore `before`: a rejected command must not leak partial state.
    }

    if (!accepted) {
      if (balances.some((b, i) => b !== before[i])) {
        return {
          step,
          reason: `rejected command mutated state: before=[${before}] after=[${balances}]`,
        };
      }
      continue;
    }

    if (balances.some((b) => b < 0)) {
      return { step, reason: `negative balance: [${balances}]` };
    }
    if (!invariant(balances, deposited, withdrawn)) {
      return {
        step,
        reason: `invariant broken: balances=[${balances}] deposited=${deposited} withdrawn=${withdrawn}`,
      };
    }
  }
  return null;
}

function sequenceCandidates(sequence: Command[], gen: Gen<Command>): Command[][] {
  const candidates: Command[][] = [];
  if (sequence.length > 1) {
    const mid = Math.floor(sequence.length / 2);
    candidates.push(sequence.slice(0, mid), sequence.slice(mid));
    for (let i = 0; i < sequence.length; i++) {
      candidates.push([...sequence.slice(0, i), ...sequence.slice(i + 1)]);
    }
  }
  for (let i = 0; i < sequence.length; i++) {
    for (const simpler of gen.shrink(sequence[i])) {
      candidates.push([...sequence.slice(0, i), simpler, ...sequence.slice(i + 1)]);
    }
  }
  return candidates;
}

/**
 * `apply` runs one command and mutates `balances` in place (it may throw
 * for rejected commands). Rejected commands must leave `balances` untouched;
 * accepted commands must keep every balance non-negative and satisfy `invariant`.
 */
export function checkSequences(
  accountCount: number,
  apply: (balances: number[], cmd: Command) => void,
  invariant: (balances: number[], totalDeposited: number, totalWithdrawn: number) => boolean,
  options: PropertyOptions & { maxCommands?: number } = {},
): SequenceResult {
  const sequences = options.runs ?? 200;
  const seed = options.seed ?? 42;
  const maxCommands = options.maxCommands ?? 40;
  const rng = mulberry32(seed);
  const gen = commandGen(accountCount);
  let commandsRun = 0;

  for (let s = 0; s < sequences; s++) {
    const length = 1 + Math.floor(rng() * maxCommands);
    const sequence = Array.from({ length }, () => gen.generate(rng));
    commandsRun += length;

    const initial = runSequence(accountCount, sequence, apply, invariant);
    if (initial === null) continue;

    let current = sequence.slice(0, initial.step + 1);
    let currentFailure = initial;
    let shrinkSteps = current.length < sequence.length ? 1 : 0;
    let improved = true;

    while (improved) {
      improved = false;
      for (const candidate of sequenceCandidates(current, gen)) {
        const result = runSequence(accountCount, candidate, apply, invariant);
        if (result !== null) {
          current = candidate.slice(0, result.step + 1);
          currentFailure = result;
          shrinkSteps++;
          improved = true;
          break;
        }
      }
    }

    return {
      passed: false,
      sequences: s + 1,
      commandsRun,
      seed,
      failure: {
        sequence: current,
        shrunkFrom: sequence,
        shrinkSteps,
        step: currentFailure.step,
        reason: currentFailure.reason,
      },
    };
  }
  return { passed: true, sequences, commandsRun, seed };
}

// --- Mutation score ---

export interface Mutant<S> {
  name: string;
  subject: S;
}

export interface MutationResult {
  killed: string[];
  survived: string[];
  score: number; // 0..1
}

export function mutationScore<S>(
  mutants: Mutant<S>[],
  suite: (subject: S) => boolean,
): MutationResult {
  const killed: string[] = [];
  const survived: string[] = [];
  for (const mutant of mutants) {
    let passes: boolean;
    try {
      passes = suite(mutant.subject);
    } catch {
      passes = false;
    }
    (passes ? survived : killed).push(mutant.name);
  }
  return {
    killed,
    survived,
    score: mutants.length === 0 ? 1 : killed.length / mutants.length,
  };
}

// --- Reporting ---

export function formatProperty<T>(result: PropertyResult<T>): string {
  if (result.passed) {
    return `PASS  ${result.name} (${result.runs} runs, seed ${result.seed})`;
  }
  return [
    `FAIL  ${result.name} (run ${result.runs}, seed ${result.seed})`,
    `      counterexample: ${JSON.stringify(result.counterexample)}`,
    `      shrunk from:    ${JSON.stringify(result.shrunkFrom)} in ${result.shrinkSteps} steps`,
    `      error: ${result.error}`,
  ].join("\n");
}

export function formatMutation(result: MutationResult): string {
  const pct = Math.round(result.score * 100);
  const lines = [
    `Mutation score: ${result.killed.length}/${result.killed.length + result.survived.length} killed (${pct}%)`,
  ];
  for (const name of result.survived) lines.push(`  SURVIVED  ${name}`);
  return lines.join("\n");
}
