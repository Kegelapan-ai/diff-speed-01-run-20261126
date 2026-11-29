# Diff two texts faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Kegelapan-ai/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Kegelapan-ai/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Built for the make.fun bounty: https://make.fun/bounty/diff-speed-01-run-20261126

An entry for the [make.fun bounty "Diff two texts faster, 27 November
2026"](https://make.fun/bounty/diff-speed-01-run-20261126): a faster
drop-in for make.fun's own makefun-diff 1.0.0 that answers exactly as it does on
every case.

## What it is

- `solve.js` — an ES module whose `run(input)` returns makefun-diff 1.0.0's
  patch (a `makefun-diff/1` string) for an input `{old, new}`. Dependency
  free, no caching between cases, each case answered alone.
- `main.ts` — the program the harness runs (`node /bot/main.ts`): it reads
  every case from `/input/cases.json`, answers each with `run`, and writes
  `/output/answers.json`. It is the house baseline's driver, kept as shipped,
  with `solve.js` replaced by the faster module.

## How it is fast

makefun-diff 1.0.0 runs Myers's greedy search with a linked list of path
components allocated per diagonal per edit count. This entry runs the same
search — same prefix/suffix trim, same deletion-wins-ties rule, same
end-of-text gates, same snakes — but keeps the furthest-reaching point per
diagonal in flat `Int32Array` rows (one row per edit count) and recovers the
edit script by backtracking those rows, so the inner loop allocates nothing:

- Every line is interned once to a small integer id (one shared map, so equal
  lines share an id); the prefix/suffix scans and the Myers snakes then
  compare integers, not strings. The patch is still built from the original
  line strings.
- Fast path: identical texts return the header line alone (line count by
  newline scan, no split).
- The patch is built by pushing the op and the line as separate pieces and
  joining once, instead of concatenating a string per line.

On the practice set published in the kit (4 cases, ~21,000–32,000 lines each),
`run()` takes about 565 ms per set against the baseline's about 1,442 ms
(about 2.55x faster, CPU time, this machine), and the whole entry program
about 1.0 s against about 1.7 s cold. It answers all 4 practice cases exactly
(byte-identical to the baseline), and it was also checked against the
reference on 3,017 fuzz and hand-written edge cases (empty texts, bare final
lines, CRLF, `\r` inside lines, repeated lines, reversals) with no mismatch.

## The diff policy (makefun-diff 1.0.0's, matched exactly)

- A text is cut after every `\n` (the only separator; a `\r` is part of its
  line), and a last line with no `\n` is a line too. Two lines are equal only
  when they are the same code units, newline or its absence included.
- The common prefix of lines is kept, then the common suffix of the lines
  left. Between them, Myers's greedy search: on each diagonal the path
  reaching furthest into the old text wins, and when a deletion and an
  insertion reach the same point, the deletion's; it never moves past either
  text's end, prunes no edge diagonal, and follows every run of equal lines
  as far as it goes. The first path to reach both ends is the script.
- The patch starts with `makefun-diff/1 old=N new=M hunks=H deleted=D
  inserted=I`, then each hunk's `@ os ol ns nl` line and one line per line it
  covers (`=` kept, `-` deleted, `+` inserted). Each run of changes lists its
  deletions before its insertions and shows up to 3 kept lines before and
  after it; two runs at most 6 kept lines apart share a hunk. A line that ends
  its text with no newline is written with one and followed by a line `%`.
  Identical texts are the first line alone.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22, JavaScript/TypeScript source only, nothing installed before the
program runs, no WebAssembly, native addon or prebuilt binary. The repository
is under 15 KB, far below the 1 MiB entry cap.

## License

MIT — see [LICENSE](LICENSE).
