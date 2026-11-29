// A faster drop-in for makefun-diff 1.0.0 (MIT, make.fun's own line diff, derived from
// jsdiff 9.0.0's Myers line diff). run(input) returns exactly makefun-diff's patch of
// input { old, new } — the rule in the baseline's index.js header — but without the
// baseline's per-diagonal linked-list path objects: the greedy search keeps its
// furthest-reaching x per diagonal in flat Int32Array rows (one row per edit count d),
// and the edit script is recovered by backtracking those rows with the same choice
// rule the forward search used (deletion wins ties, end-of-text gates respected).
// Nothing is cached between cases: every run() builds fresh state.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] !== '' ? 1 : 0));
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  return lines;
}

/** Line count of a text, without splitting it. */
function countLines(text) {
  if (text === '') return 0;
  let n = text.endsWith('\n') ? 0 : 1;
  let at = -1;
  for (;;) {
    at = text.indexOf('\n', at + 1);
    if (at === -1) return n;
    n++;
  }
}

/**
 * The edit runs of the middle region a[0..N) into b[0..M), as [{kind, count}] in
 * order — the baseline's editRuns, same script. N and M are both > 0 here (the
 * empty side is handled by the caller, where the script is forced).
 */
function myersRuns(a, N, b, M) {
  // Vs[d] is the furthest-reaching x per diagonal k of edit count d, indexed k + d
  // (k from -d to d step 2); -1 marks a diagonal with no path at that d.
  const Vs = [];
  let v = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < N && y < M && a[x] === b[y]) { x++; y++; }
  v[0] = x;
  Vs.push(v);
  if (x >= N && y >= M) return [{ kind: KEEP, count: x }];

  let D = -1;
  let kFinal = 0;
  outer: for (let d = 1; d <= N + M; d++) {
    v = new Int32Array(2 * d + 1);
    const prev = Vs[d - 1];
    // pi is the current diagonal's index in prev for its insertion predecessor
    // (k + d); the deletion predecessor sits two slots lower. Both advance by 2
    // per k step, so no index arithmetic runs inside the loop.
    let pi = 0;
    for (let k = -d; k <= d; k += 2, pi += 2) {
      const idx = k + d;
      // Predecessors from d - 1: deletion from diagonal k - 1, insertion from k + 1.
      const remX = k === -d ? -1 : prev[pi - 2];
      const addX = k === d ? -1 : prev[pi];
      // Gates in count coordinates (baseline's oldPos is a last-consumed index, so its
      // "+1 < len" is "count < len" here; its insertion gate allows reaching newLen).
      const canRemove = remX >= 0 && remX < N;
      const canAdd = addX >= 0 && addX - k <= M;
      if (!canRemove && !canAdd) { v[idx] = -1; continue; }
      // The baseline's tie-break: further into the old text wins, deletion on a tie.
      const byDel = canRemove ? remX + 1 : -2;
      const byIns = canAdd ? addX : -2;
      x = byDel >= byIns ? byDel : byIns;
      y = x - k;
      while (x < N && y < M && a[x] === b[y]) { x++; y++; }
      v[idx] = x;
      if (x >= N && y >= M) { D = d; kFinal = k; break outer; }
    }
    Vs.push(v);
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack the stored rows: recompute each step's choice exactly as the forward
  // search made it, walk the snake back, and record the step. Segments are collected
  // in reverse, then reversed and merged into runs.
  const segs = [];
  x = N;
  y = M;
  let k = kFinal;
  for (let d = D; d >= 1; d--) {
    const prev = Vs[d - 1];
    const remX = k === -d ? -1 : prev[k + d - 2];
    const addX = k === d ? -1 : prev[k + d];
    const canRemove = remX >= 0 && remX < N;
    const canAdd = addX >= 0 && addX - k <= M;
    const byDel = canRemove ? remX + 1 : -2;
    const byIns = canAdd ? addX : -2;
    const isDel = byDel >= byIns;
    const prevK = isDel ? k - 1 : k + 1;
    const prevX = isDel ? remX : addX;
    const prevY = prevX - prevK;
    const ex = isDel ? prevX + 1 : prevX;
    const ey = isDel ? prevY : prevY + 1;
    const keeps = x - ex;
    if (keeps > 0) segs.push({ kind: KEEP, count: keeps });
    segs.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    x = prevX;
    y = prevY;
    k = prevK;
  }
  if (x > 0) segs.push({ kind: KEEP, count: x });
  segs.reverse();
  const runs = [];
  for (const s of segs) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it, pushed as separate pieces (no per-line concat): its op, the line, and "%" on a line of its own when it had no newline. */
function pushWritten(out, op, line) {
  if (line.endsWith('\n')) { out.push(op, line); }
  else { out.push(op, line, '\n%\n'); }
}

/** make.fun's own patch of input.old into input.new (the baseline's header rule). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  // Fast path: identical texts are the first line alone.
  if (oldText === newText) {
    const n = countLines(oldText);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const n = a.length;
  const m = b.length;
  // Intern every line to a small integer id (one shared map, so equal lines share
  // an id): the prefix/suffix scans and the Myers snakes then compare integers,
  // not strings. The patch itself is still built from the original line strings.
  const idMap = new Map();
  const ai = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const s = a[i];
    let id = idMap.get(s);
    if (id === undefined) { id = idMap.size; idMap.set(s, id); }
    ai[i] = id;
  }
  const bi = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const s = b[i];
    let id = idMap.get(s);
    if (id === undefined) { id = idMap.size; idMap.set(s, id); }
    bi[i] = id;
  }
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const midN = n - prefix - suffix;
  const midM = m - prefix - suffix;
  if (midN === 0) {
    if (midM > 0) runs.push({ kind: INSERT, count: midM });
  } else if (midM === 0) {
    runs.push({ kind: DELETE, count: midN });
  } else {
    runs.push(...myersRuns(ai.slice(prefix, n - suffix), midN, bi.slice(prefix, m - suffix), midM));
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushWritten(out, KEEP, a[at]);
      for (let i = 0; i < c.dels; i++) pushWritten(out, DELETE, a[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushWritten(out, INSERT, b[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, KEEP, a[at]);
  }
  return out.join('');
}
