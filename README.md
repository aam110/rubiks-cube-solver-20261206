# Rubik's Cube Solver

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/aam110/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/aam110/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A fast, deterministic Rubik's Cube solver in pure Node.js (stdlib only, no
dependencies, no network). It implements Kociemba's two-phase algorithm,
written from scratch: phase 1 reduces the cube to the G1 subgroup (oriented
corners and edges, slice edges in the slice), phase 2 solves inside G1.

## How it works

- **Cubie model** with the six basic face turns; coordinates for corner
  twist, edge flip, slice combination, corner permutation, UD-edge
  permutation and slice permutation.
- **Pruning tables** built at startup by BFS: a joint twist x flip table,
  slice-combination table, twist x slice and flip x slice tables for
  phase 1; corner-perm, edge-perm, slice-perm plus combined
  corner-perm x slice-perm and edge-perm x slice-perm tables for phase 2.
  The combined tables are nearly tight, so the search rarely chases a
  G1 state that looks close but is not.
- **Search**: depth-first branch-and-bound over three axes (U/D, F/B, R/L
  as the phase-1 axis), keeping the best solution found. Phase 1 uses a
  greedy move order by the phase-1 heuristic; a cheap phase-2 lower bound
  skips G1 states that cannot beat the current best. Every search is
  bounded by **node count, never wall clock**, so two runs write
  byte-identical outputs.
- **Self-check**: each answer is replayed on the scrambled cube before it
  is written; a wrong answer is reported on stderr.

## Usage

```sh
node main.ts
```

Reads every `cube.txt` under `$MAKEFUN_INPUT_DIR` (default `/input`) and
writes `solution.txt` (space-separated moves) under `$MAKEFUN_OUTPUT_DIR`
(default `/output`). One run answers all 10 cubes in about 30 seconds.

## Verified numbers (6 December 2026)

| Set | Score | Mean moves | Solved |
|-----|-------|------------|--------|
| Practice (kit, pars 14–16) | 697,332 | 19.1 | 10/10 |
| Hard set 1 (self-drawn, pars 15–18) | 825,578 | 19.0 | 10/10 |
| Hard set 2 (self-drawn, pars 15–18) | 866,111 | 18.9 | 10/10 |

Determinism: two runs on the practice set produce byte-identical
`solution.txt` files (sha256 verified). Repo size is under 1 MiB.

## License

MIT — see `LICENSE`.
