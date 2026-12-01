# Rubik's Cube solver — make.fun, 29 November 2026

A from-scratch implementation of Kociemba's two-phase algorithm in a single
`main.ts` (Node 22, no dependencies, no network). It reads the 10 scrambled
cubes of a set from `$MAKEFUN_INPUT_DIR` (default `/input`) and writes one
`solution.txt` per instance to `$MAKEFUN_OUTPUT_DIR` (default `/output`).

## How it works

- **Own cubie model** (`cp/co/ep/eo`) with the six quarter turns, plus a
  facelet parser/serialiser in Kociemba order (U R F D L B).
- **Own coordinates**: corner twist (3^7), edge flip (2^11), slice-edge
  placement FRtoBR (11,880), corner placement URFtoDLF (20,160), edge
  placements URtoUL / UBtoDF (1,320 each) and URtoDF (20,160, G1 only),
  each ranked/unranked with original combinatorial code.
- **Own tables**: every move table and pruning table (slice×twist,
  slice×flip, slice×corner×parity, slice×edge×parity) is generated at
  runtime by breadth-first search — nothing is shipped precomputed.
- **Own IDA\* search**: phase 1 reaches the subgroup
  `<U, D, R2, F2, L2, B2>`; phase 2 solves inside it. Per cube the solver
  first finds a solution of at most 22 moves (so every cube is always
  answered), then keeps searching, seeded with that best length, for
  strictly shorter solutions.

## Determinism

The search is cut off by **fixed node counts only** — 25,000,000 nodes per
cube for the improvement pass — never by the wall clock, and no randomness
is used anywhere. Two runs on the same inputs write byte-identical outputs.

## Results (practice set, kit scorer)

| | score | lengths |
|---|---|---|
| House baseline (two-phase 1.0.0, first solution) | 564,967 | 21, 22, 22, 22, 22, 22, 22, 22, 22, 21 |
| This solver | **662,198** | 16, 20, 20, 21, 19, 20, 20, 19, 20, 20 |

Also tested on two extra self-drawn random sets (same generator rules):
731,470 and 677,041, against baselines of 606,271 and 583,485. Whole-set
wall time is ~19–28 s on this machine, well inside the 60 s budget.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
