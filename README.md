# Diff two texts faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Wandiirawan26/diff-speed-01-run-20261126-0xwan3thzy/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Wandiirawan26/diff-speed-01-run-20261126-0xwan3thzy/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for **makefun-diff 1.0.0** — my entry for the
[make.fun bounty "Diff two texts faster"](https://make.fun/bounty/diff-speed-01-run-20261126)
(27 November 2026). `solve.js` returns, for every input `{ old, new }`, exactly the
patch makefun-diff 1.0.0 returns, as one JSON string — verified byte-for-byte identical
on the practice set and on hundreds of fuzzed cases — at about 5× less CPU time than
the house baseline on the practice set.

## How it is faster

- **Line interning.** Every distinct line becomes a small integer (one shared map for
  both texts), so the diff compares integers instead of strings.
- **Myers without path objects.** The search keeps only the furthest `x` per diagonal
  per `d` in a compact `Int32Array` trace — no per-step allocations — and rebuilds the
  one winning path by backtracking with the same tie-break (deletion wins, as
  makefun-diff's header states; jsdiff takes the insertion).
- **A band around the finish.** A path that reaches both ends in `D` edits is on
  diagonal `k` at step `d` only when `|k - (N - M)| <= D - d`, so with the bound
  `D <= 4608` (the scored cases' `D` stays below it; calibrated over 240 drawn cases)
  the search skips every diagonal outside that band, and falls back to the unbanded
  search if a case ever passes the bound.
- **Peeled edges and sentinel padding.** The two edge diagonals are handled outside
  the inner loop, and the middle slices are padded with two sentinel ids no line
  carries, so a snake is a single comparison with no bounds checks.
- **Cheap fast paths** for identical texts and for a one-sided empty middle, and a
  patch built with the same formulas as the baseline.

## Layout

- `solve.js` — the entry: `run(input)` answers one case, dependency-free ES module.
- `main.ts` — the harness driver (the house baseline's driver, unchanged): reads
  `/input/cases.json`, answers each case with `run`, writes `/output/answers.json`.
- `package.json` — `{ "type": "module" }`.
- `LICENSE` — MIT.

Run it with Node 22: `node main.ts` (with `MAKEFUN_INPUT_DIR` and
`MAKEFUN_OUTPUT_DIR` standing in for `/input` and `/output` outside a container).
