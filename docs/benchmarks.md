# Conatus benchmarks

## Benchmark Effort Check

Use the [evaluation procedure](product-evaluation.md#reproduce-the-assessment-comparison) to compare local rules with supported effort levels and optional model checkers.

Use the [live Effort Check test suite](effort-check-live-tests.md) to evaluate Guide and Work recommendations, composer and dispatch behaviour, and independently verified outcomes. It includes exact prompts, repeatable conditions and a run record template.

## Compare goal workflows

The Node.js queue fixture covers a copy change, a restart bug and a documentation update. Run `sh docs/benchmarks/allocation-work-fixture.sh comparison` to prepare clean checkouts at the same Git revision. It prints a temporary directory with `objective.txt` and `accept.cjs`. Run the verifier as `node /path/to/fixture/accept.cjs /path/to/fixture/CHECKOUT`.

Use the same goal, Work model, starting effort, sandbox and approval reviewer in each checkout. Record Guide settings and tool permissions. In Conatus, develop the task in Guide and send the implementation request in Work. Measure elapsed time, provider usage and interventions, then run the independent verifier on each result.

## Historical plan runs

Existing reports can still be compared with [the portable benchmark script](../scripts/goal-benchmark.cjs). It accepts older plan report JSON and dedicated Codex Work or standalone goal rollouts. Run `node scripts/goal-benchmark.cjs` for the accepted inputs.

The [project plan archive](plans/README.md#retired-benchmark-setups) retains prior evaluation procedures and results.
