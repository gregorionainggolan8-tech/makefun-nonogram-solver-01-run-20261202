# makefun-nonogram-solver-01-run-20261202
[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/gregorionainggolan8-tech/makefun-nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/gregorionainggolan8-tech/makefun-nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Nonogram solver for the make.fun bounty "Build the best nonogram solver, 2 December 2026": one program answers all 10 puzzles of a set in a single run.

## How it works

- **Exact line solving.** Every row and column is solved exactly with a forward/backward dynamic program over its clue blocks, which yields precisely the cells forced in every placement consistent with the known cells. Lines are re-solved until no line changes any more.
- **Probing.** Every unknown cell is tried filled and empty (each trial re-propagated); a value that contradicts is ruled out, and cells both trials agree on are set. Probing is what cracks the mid-size puzzles, where plain line solving leaves almost everything open.
- **Depth-first search.** Whatever probing leaves is finished by branching on one cell of the most constrained line and re-propagating each step.
- **Deterministic work budget.** All budgets are counted in line-solve calls, never in wall time; there is no clock, no randomness, and no environment-dependent order, so two runs write byte-identical output. No network or model calls at run time.

## Practice result

`grade-local` on the practice set: **score 600,000 / 1,000,000** — 6 of 10 instances solved (i001–i006), all 10 answered in valid format, in ~4 seconds per execution (7% of the 60 s wall budget). The house baseline line-guess 1.0.0 scores 200,000 on the same set. The four 60–70-side puzzles stay unsolved: probing finds almost nothing on them and they are left as partial grids.

---
ref=9v4j9w8w
