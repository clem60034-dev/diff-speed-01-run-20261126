// A faster drop-in for makefun-diff 1.0.0.
//
// The answer is make.fun's own patch of { old, new }, byte for byte what
// makefun-diff 1.0.0 returns. The reference is a Myers search that builds
// a linked list of components for every (edits, diagonal) it visits, so
// it spends its time allocating objects. This module runs the same search
// — the same diagonals, the same tie-break (a deletion wins when a
// deletion and an insertion reach the same point), the same snake, the
// same first path to reach both ends — but on integer line ids in typed
// arrays, with no object made inside the search. The V of every edit
// count is kept, and the winning path is walked back from it, so the
// edit script is the search's own, not a re-derivation.
//
// Lines. A text is cut after every "\n" (the only separator; a "\r" is
// part of its line), and a last line with no "\n" is a line too. Two
// lines are equal when they are the same code units, newline or its
// absence included. Equal lines share one id, so every comparison in
// the search is an integer comparison.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** The ids of lines, equal lines sharing one id, from one map for both texts. */
function intern(lines, from, to, map) {
  const ids = new Int32Array(to - from);
  for (let i = from; i < to; i++) {
    const line = lines[i];
    let id = map.get(line);
    if (id === undefined) {
      id = map.size;
      map.set(line, id);
    }
    ids[i - from] = id;
  }
  return ids;
}

// ---------------------------------------------------------------- the search

/**
 * Myers's greedy search over the middle lines (after the common prefix
 * and suffix are cut), on line ids. Returns the V of every edit count,
 * the edit distance D and the end diagonal, so the winning path can be
 * walked back. V[d] is an Int32Array of length 2d+1: V[d][k+d] is the
 * old lines consumed after d edits and the snake on diagonal k, or -1
 * where no path reached that diagonal.
 */
function search(a, b) {
  const n = a.length;
  const m = b.length;
  const kEnd = n - m;
  const Vs = [];
  // d = 0: the snake from the first lines, on diagonal 0.
  const v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  const left0 = n < m ? n : m;
  let s0 = 0;
  while (s0 < left0 && a[s0] === b[s0]) s0++;
  x = s0;
  y = s0;
  v0[0] = x;
  Vs.push(v0);
  if (x === n && y === m) return { Vs, D: 0, kEnd };
  const maxEdit = n + m;
  for (let d = 1; d <= maxEdit; d++) {
    const prev = Vs[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      // The deletion's path, from diagonal k-1, and the insertion's, from k+1.
      // A diagonal outside the last count's range holds no path.
      const prevDel = k > -d ? prev[k + d - 2] : -1;
      const prevIns = k < d ? prev[k + d] : -1;
      // A move past the end of either text is no candidate.
      const canRemove = prevDel >= 0 && prevDel < n;
      const canAdd = prevIns >= 0 && prevIns - k <= m;
      if (!canRemove && !canAdd) {
        cur[k + d] = -1;
        continue;
      }
      // The candidate further into the old text, and the deletion when
      // both reach the same point.
      const byDeletion = canRemove ? prevDel + 1 : -2;
      const byInsertion = canAdd ? prevIns : -2;
      let xx = byDeletion >= byInsertion ? byDeletion : byInsertion;
      let yy = xx - k;
      // The snake: every line equal in both texts, as far as it goes.
      // Its length is bounded by the lines left in either text.
      const left = n - xx < m - yy ? n - xx : m - yy;
      let s = 0;
      while (s < left && a[xx + s] === b[yy + s]) s++;
      xx += s;
      yy += s;
      cur[k + d] = xx;
      if (xx === n && yy === m) {
        Vs.push(cur);
        return { Vs, D: d, kEnd };
      }
    }
    Vs.push(cur);
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/**
 * The edit script's runs, walked back from the winning path: [{ kind,
 * count }] in order, kind one of '=', '-' and '+'. The walk replays the
 * search's own choice at each edit count, so it is the path the search
 * found, not another shortest one.
 */
function backtrack(a, b, Vs, D) {
  const n = a.length;
  const m = b.length;
  const rev = [];
  let x = n;
  let y = m;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const prev = Vs[d - 1];
    const prevDel = k > -d ? prev[k + d - 2] : -1;
    const prevIns = k < d ? prev[k + d] : -1;
    const canRemove = prevDel >= 0 && prevDel < n;
    const canAdd = prevIns >= 0 && prevIns - k <= m;
    const byDeletion = canRemove ? prevDel + 1 : -2;
    const byInsertion = canAdd ? prevIns : -2;
    let xEdit;
    let yEdit;
    let xPrev;
    let yPrev;
    let isDel;
    if (byDeletion >= byInsertion) {
      isDel = true;
      xEdit = byDeletion;
      yEdit = byDeletion - k;
      xPrev = prevDel;
      yPrev = prevDel - (k - 1);
    } else {
      isDel = false;
      xEdit = byInsertion;
      yEdit = byInsertion - k;
      xPrev = prevIns;
      yPrev = prevIns - (k + 1);
    }
    // The snake from the edit to here: kept lines.
    const keep = x - xEdit;
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    x = xPrev;
    y = yPrev;
  }
  // d = 0: the first snake, from the first lines.
  if (x > 0) rev.push({ kind: KEEP, count: x });
  rev.reverse();
  const runs = [];
  for (const op of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === op.kind) last.count += op.count;
    else runs.push({ kind: op.kind, count: op.count });
  }
  return runs;
}

// ---------------------------------------------------------------- the patch

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new. */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  if (input.old === input.new) {
    return `${FORMAT} old=${n} new=${m} hunks=0 deleted=0 inserted=0\n`;
  }
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const map = new Map();
  const aId = intern(a, prefix, n - suffix, map);
  const bId = intern(b, prefix, m - suffix, map);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (aId.length > 0 || bId.length > 0) {
    const { Vs, D } = search(aId, bId);
    runs.push(...backtrack(aId, bId, Vs, D));
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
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
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
