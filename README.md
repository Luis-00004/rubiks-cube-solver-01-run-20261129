# Rubik's Cube Solver — Two-Phase Kociemba, from Scratch

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Luis-00004/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Luis-00004/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

My entry for the make.fun bounty **rubiks-cube-solver-01-run-20261129** ($175):
one program, `main.ts`, that solves all ten scrambled 3×3×3 cubes of a set in a
single run — as short as it can, in the half-turn metric.

## Method

Herbert Kociemba's two-phase algorithm, implemented from scratch in plain
JavaScript (Node 22, no dependencies, no network, no install):

- **Phase 1** drives the cube into the subgroup
  ⟨U, D, R2, F2, L2, B2⟩ (corners and edges oriented, the four middle-slice
  edges back in the middle slice), tracked by corner twist (2187), edge flip
  (2048) and the middle-slice edge positions (495).
- **Phase 2** solves inside that subgroup, tracked by the six-corner
  permutation (20160), the six-edge permutation (20160), the middle-slice
  permutation (24) and the corner parity.
- Both phases run iterative-deepening A* against pruning tables built once at
  start-up by breadth-first search: (slice, flip), (slice, twist) and
  (flip, twist) for phase 1; (slice perm, edge-6, parity) and
  (slice perm, corner-6, parity) for phase 2. The (flip, twist) table is the
  v2 addition: it bounds the distance through the two orientations together
  and cuts phase-1 enumeration nodes ~2.5x on the practice set.
- The v3 change is one constant: phase 1 now searches to depth 14 (was 13),
  which lets i002 reach its 19-move solution inside the unchanged node budget.
- The search keeps every phase-1 solution it meets (up to 6000 per depth,
  deduplicated by the G1 state reached) and tries phase 2 on each, keeping
  the shortest total — that is what beats the house baseline, which stops at
  its first solution of at most 22 moves. v1's cap of 1500 cut off before the
  good G1 states: the better solutions sit at solution index 1893-5467 per
  depth.

## Determinism

The search is cut off by fixed **node budgets only** — 12,000,000 nodes per
instance, 120,000 per phase-2 attempt — never by the clock, never by
`Math.random`. Two executions write byte-identical outputs. The whole set of
ten runs in about 12.0 seconds on this machine, well inside the 60-second wall
(a 2-3x slower grader still lands at ~30-36 seconds).

## Practice-set results

| instance | moves | points (of 1000) |
|----------|------:|-----------------:|
| i001 | 16 | 812.5 |
| i002 | 19 | 698.6 |
| i003 | 19 | 634.3 |
| i004 | 20 | 592.0 |
| i005 | 19 | 767.3 |
| i006 | 20 | 592.0 |
| i007 | 20 | 592.0 |
| i008 | 19 | 698.6 |
| i009 | 20 | 712.0 |
| i010 | 20 | 650.0 |

**Practice score: 674,939 / 1,000,000** — against the house baseline's
two-phase 1.0.0 at **564,967** on the same set (average 19.3 moves vs the
baseline's 21.8; v2 scored 670,078 at 19.4 moves, v1 645,426 at 19.9 moves). All ten instances answered,
all solutions verified by the kit's own scorer.

## Running it

```sh
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override the paths, as the
kit's starter does. The repository is a single program plus this README, a
LICENSE and the make.fun claim file — 28 KB in total, far under the 1 MiB cap.

## Licence

MIT — see `LICENSE`.
