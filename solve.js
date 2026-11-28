// A faster drop-in for makefun-diff 1.0.0 (make.fun's own line diff, MIT, derived from
// jsdiff 9.0.0). Written from the rule in the house baseline's vendor/makefun-diff/index.js
// header: lines cut after every "\n", common prefix then common suffix, Myers's greedy
// search that keeps the furthest point per diagonal and takes the deletion on a tie
// (jsdiff takes the insertion), no move past either text's end, no edge-diagonal pruning,
// snakes followed as far as they go, first path to both ends wins; then the patch with
// 3 lines of context and hunks merged across at most 6 kept lines.
//
// Speed comes from interning lines to small integers (comparisons become int compares),
// a Myers search over Int32Arrays that stores only the furthest x per diagonal per d
// (a compact trace, no path objects at all) and rebuilds the one winning path by
// backtracking with the same tie-break, and a patch built with the same formulas as the
// baseline. The search's edge diagonals are peeled out of the inner loop, and the
// middle slices are padded with two sentinel ids (-1, -2) so a snake is a single
// comparison with no bounds checks. Each case is answered alone: nothing is shared
// between run() calls.

/** Run kinds in the edit script, in the order the patch lists them. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The patch's first word, and the kept lines a hunk shows before and after each run. */
const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/**
 * The band the search stays in: a path that reaches both ends in D edits is on
 * diagonal k at step d only when |k - (N - M)| <= D - d (each edit moves the diagonal
 * by at most one, and the snake never moves it), so with an upper bound DUB on D the
 * diagonals outside |k - (N - M)| <= DUB - d hold no path the winner can use. The
 * scored cases' D stays below 4608 (calibration: 2552..4537 over 240 drawn cases, and
 * the generator's changed-line band caps it near there); a case past it falls back to
 * the unbanded search, which is always right.
 */
const DUB = 4608;

/**
 * The edit runs of the middle slices a (length N) into b (length M), as
 * [kind, count] pairs in order: Myers's greedy search, then a backtrack of the winning
 * path. N and M are both > 0 here; the empty sides are handled by the caller.
 * a2/b2 are a/b padded with one sentinel each (-1 for the old text, -2 for the new),
 * two ids no line carries, so a snake stops at either end on the comparison alone.
 * Returns null when the band empties (D > DUB), for the caller to retry unbanded.
 */
function myersSearch(a2, b2, N, M, kEnd0, banded) {
  // Vs[d] is the trace of step d: Vs[d][i] is the furthest old-lines-consumed count x
  // on diagonal k = 2*i - d after that step's snake, or -1 when no path reaches it.
  // Only the band's entries are written when banded; the backtrack reads only those.
  const Vs = [];
  let x = 0;
  let y = 0;
  while (a2[x] === b2[y]) { x++; y++; }
  const v0 = new Int32Array(1);
  v0[0] = x;
  Vs.push(v0);
  let D = 0;
  let kEnd = 0;
  if (x < N || y < M) {
    let done = false;
    for (let d = 1; d <= N + M && !done; d++) {
      const R = DUB - d;
      const kLo = banded ? Math.max(-d, kEnd0 - R) : -d;
      const kHi = banded ? Math.min(d, kEnd0 + R) : d;
      const iLo = Math.ceil((kLo + d) / 2);
      const iHi = Math.floor((kHi + d) / 2);
      if (iLo > iHi) return null; // the band is empty: D > DUB
      const prev = Vs[d - 1];
      const cur = new Int32Array(d + 1);
      // Diagonal k = -d (i = 0): no deletion, only an insertion off prev[0].
      if (iLo === 0) {
        const xa = prev[0];
        if (xa < 0 || xa + d - 1 >= M) {
          cur[0] = -1;
        } else {
          let xx = xa;
          let yy = xx + d;
          while (a2[xx] === b2[yy]) { xx++; yy++; }
          cur[0] = xx;
        }
      }
      const iStart = iLo > 1 ? iLo : 1;
      const iStop = iHi < d ? iHi : d - 1;
      let k = 2 * iStart - d;
      for (let i = iStart; i <= iStop; i++, k += 2) {
        // The (d-1) paths on diagonals k-1 and k+1 sit at prev[i-1] and prev[i].
        // A deletion is a candidate while an old line is left on k-1, an insertion
        // while a new line is left on k+1; the deletion wins the tie, as the header
        // says. -1 means the diagonal has no path at d-1.
        const xr = prev[i - 1];
        const xa = prev[i];
        const byDel = xr >= 0 && xr < N ? xr + 1 : -2;
        const byIns = xa >= 0 && xa - k - 1 < M ? xa : -2;
        let xx = byDel >= byIns ? byDel : byIns;
        if (xx < 0) { cur[i] = -1; continue; }
        let yy = xx - k;
        while (a2[xx] === b2[yy]) { xx++; yy++; }
        cur[i] = xx;
      }
      // Diagonal k = d (i = d): no insertion, only a deletion off prev[d-1].
      if (iHi === d) {
        const xr = prev[d - 1];
        if (xr < 0 || xr >= N) {
          cur[d] = -1;
        } else {
          let xx = xr + 1;
          let yy = xx - d;
          while (a2[xx] === b2[yy]) { xx++; yy++; }
          cur[d] = xx;
        }
      }
      Vs.push(cur);
      // Only diagonal kEnd0 = N - M can hold both ends (there x = N and y = M), so
      // the search ends when its furthest point there reaches N; it sits at
      // i = (kEnd0 + d) / 2 when d has kEnd0's parity.
      if (((kEnd0 + d) & 1) === 0) {
        const iEnd = (kEnd0 + d) >> 1;
        if (iEnd >= iLo && iEnd <= iHi && cur[iEnd] === N) {
          D = d;
          kEnd = kEnd0;
          done = true;
        }
      }
    }
    if (!done) throw new Error('makefun-diff: the search ended without reaching both ends');
  }
  // Backtrack the winning path from (D, kEnd): at each step recompute the same
  // decision the forward search made from Vs[d-1], take the snake that followed it,
  // and step back over the edit. Runs come out last-first, so reverse at the end.
  const rev = [];
  let d = D;
  let k = kEnd;
  let xx = N;
  let yy = M;
  while (d > 0) {
    const prev = Vs[d - 1];
    const i = (k + d) >> 1;
    const xr = i > 0 ? prev[i - 1] : -1;
    const xa = i < d ? prev[i] : -1;
    let del;
    if (xr < 0 || xr >= N) del = false;
    else if (xa < 0 || xa - k - 1 >= M) del = true;
    else del = xr + 1 >= xa;
    const xs = del ? xr + 1 : xa;
    const s = xx - xs; // the snake that followed this edit
    if (s > 0) rev.push([KEEP, s]);
    rev.push([del ? DELETE : INSERT, 1]);
    if (del) { xx = xs - 1; yy = xs - k; k--; }
    else { xx = xs; yy = xs - k - 1; k++; }
    d--;
  }
  if (xx > 0) rev.push([KEEP, xx]); // the d=0 snake from (0, 0)
  rev.reverse();
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** The edit runs, banded first and unbanded when the band empties (D > DUB). */
function myersRuns(a2, b2, N, M) {
  const kEnd0 = N - M;
  if (kEnd0 <= DUB && kEnd0 >= -DUB) {
    const banded = myersSearch(a2, b2, N, M, kEnd0, true);
    if (banded !== null) return banded;
  }
  return myersSearch(a2, b2, N, M, kEnd0, false);
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    // Identical texts are the first line alone.
    let n = 0;
    for (let i = 0; i < oldText.length; i++) if (oldText.charCodeAt(i) === 10) n++;
    if (oldText.length > 0 && oldText.charCodeAt(oldText.length - 1) !== 10) n++;
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  // Tokenize each text into lines (cut after every "\n"; a last line with no "\n" is
  // a line too) and intern every distinct line to a small integer, shared by both
  // texts so equal lines compare as equal integers. Only a text's last line can lack
  // its "\n", so lines with one and the bare last line intern in separate maps under
  // one id space; strs[id] is the line without its "\n", isNL[id] says it had one.
  const nlIds = new Map();
  const bareIds = new Map();
  const strs = [];
  const isNL = [];
  const internNL = (part) => {
    let id = nlIds.get(part);
    if (id === undefined) {
      id = strs.length;
      nlIds.set(part, id);
      strs.push(part);
      isNL.push(1);
    }
    return id;
  };
  const internBare = (part) => {
    let id = bareIds.get(part);
    if (id === undefined) {
      id = strs.length;
      bareIds.set(part, id);
      strs.push(part);
      isNL.push(0);
    }
    return id;
  };
  const tokenize = (text) => {
    const parts = text.split('\n');
    const last = parts.length - 1;
    const arr = new Int32Array(last + (parts[last] !== '' ? 1 : 0));
    for (let i = 0; i < last; i++) arr[i] = internNL(parts[i]);
    if (parts[last] !== '') arr[last] = internBare(parts[last]);
    return arr;
  };
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  const pLim = n < m ? n : m;
  while (prefix < pLim && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  let midRuns;
  if (N === 0 && M === 0) midRuns = [];
  else if (N === 0) midRuns = [[INSERT, M]];
  else if (M === 0) midRuns = [[DELETE, N]];
  else {
    // Padded copies of the middle slices, with sentinel ids no line carries.
    const a2 = new Int32Array(N + 1);
    a2.set(a.subarray(prefix, n - suffix));
    a2[N] = -1;
    const b2 = new Int32Array(M + 1);
    b2.set(b.subarray(prefix, m - suffix));
    b2[M] = -2;
    midRuns = myersRuns(a2, b2, N, M);
  }
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of midRuns) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept
  // lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  // A line as the patch writes it: its op, the line, a newline, and "%" on a line of
  // its own when it had none.
  const written = (op, id) => {
    const s = strs[id];
    return isNL[id] ? op + s + '\n' : op + s + '\n%\n';
  };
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
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}
