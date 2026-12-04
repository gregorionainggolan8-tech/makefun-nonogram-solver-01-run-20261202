// Nonogram solver: exact DP line solving + propagation to a fixpoint,
// probing, then depth-first search.
//
// Approach (chosen after theme research): every row/column is solved exactly
// with a forward/backward DP over its clue blocks, which yields precisely the
// cells forced in every placement consistent with the known cells. Lines are
// re-solved until no line changes any more. Puzzles here are guaranteed not to
// finish by line solving alone, so the solver then probes: every unknown cell
// is tried filled and empty (each trial re-propagated), a value that
// contradicts is ruled out, and cells both trials agree on are set. Probing
// is what cracks the mid-size puzzles, where plain line solving leaves almost
// everything open. Whatever probing leaves is finished by depth-first search
// branching on one cell of the most constrained line, re-propagating each
// step. That combination (exact line DP + propagation + probing + DFS) is the
// classic pbnsolve-style design and fits these random planted puzzles: the
// planted density (~0.5) makes line solving strong, probing collapses the
// remaining ambiguity on most puzzles, and DFS closes the small remainder.
//
// Determinism: every budget is counted in line-solve calls, never in wall
// time; no clock, no randomness, no environment-dependent order anywhere, so
// two runs write byte-identical output. No network or model calls at run time.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR, default /input; writes
// $MAKEFUN_OUTPUT_DIR, default /output; one solution.txt per instance id).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---- Deterministic work budgets (counted, never clock-based) -------------
// One "unit" is one line-solve call. The whole set shares WORK_BUDGET, so a
// single hard puzzle can never eat the 60 s wall for the other nine.
let workUnits = 0;
let budgetHit = false;
const WORK_BUDGET = 500000;
// Max line solves probing may spend on one puzzle.
const PROBE_BUDGET = 150000;
// Max DFS nodes explored for one puzzle (each node = one propagation).
const NODE_CAP = 2000;
// Only run DFS when this many cells or fewer are still unknown after probing;
// a puzzle with thousands of unknowns left is not closable by cell DFS.
const DFS_UNKNOWN_LIMIT = 300;

// ---- Reused scratch buffers (line solving is never re-entrant) -----------
// Lines are at most 70 long with at most ~35 blocks; buffers are sized well
// above that so no allocation happens inside the hot loop.
const MAXN = 128;
const MAXM = 64;
const Fbuf = new Uint8Array((MAXN + 1) * (MAXM + 1));
const Bbuf = new Uint8Array((MAXN + 1) * (MAXM + 1));
const emptyAbleBuf = new Uint8Array(MAXN);
const noFillBuf = new Int32Array(MAXN + 1);
const fillableBuf = new Uint8Array(MAXN);
const emptyableBuf = new Uint8Array(MAXN);
const knownBuf = new Int8Array(MAXN);

// ---- Exact line solver ---------------------------------------------------
// known: array-like of -1/0/1, length n. clue: block lengths.
// Returns { conflict: true } or { conflict: false, forced: [[pos, value]] }
// with only cells that are still unknown in `known`.
// Method: F[i][j] = first j blocks fit in the first i cells;
// B[i][j] = last j blocks fit in cells [i, n). A cell can be empty iff some
// split (j blocks before it, the rest after it) is feasible; it can be filled
// iff some block can be placed covering it with feasible prefix/suffix.
// A cell forced in every consistent placement is fixed, the rest stay open.
function lineSolve(known, clue) {
  workUnits++;
  if (workUnits > WORK_BUDGET) {
    budgetHit = true;
    return { conflict: true };
  }
  const n = known.length;
  const m = clue.length;
  const emptyAble = emptyAbleBuf;
  const noFill = noFillBuf;
  for (let i = 0; i < n; i++) {
    emptyAble[i] = known[i] !== FILLED ? 1 : 0;
    noFill[i + 1] = noFill[i] + (known[i] === EMPTY ? 1 : 0);
  }
  const allFillable = (a, b) => noFill[b] - noFill[a] === 0;

  if (m === 0) {
    const forced = [];
    for (let i = 0; i < n; i++) {
      if (known[i] === FILLED) return { conflict: true };
      if (known[i] === UNKNOWN) forced.push([i, EMPTY]);
    }
    return { conflict: false, forced };
  }

  const W1 = m + 1;
  const F = Fbuf;
  F[0] = 1;
  for (let j = 1; j <= m; j++) F[j] = 0; // boundary row: 0 blocks in 0 cells only
  for (let i = 1; i <= n; i++) {
    F[i * W1] = F[(i - 1) * W1] && emptyAble[i - 1] ? 1 : 0;
    for (let j = 1; j <= m; j++) {
      let v = 0;
      if (F[(i - 1) * W1 + j] && emptyAble[i - 1]) {
        v = 1;
      } else {
        const c = clue[j - 1];
        if (i >= c && allFillable(i - c, i)) {
          if (i - c === 0) {
            if (j === 1) v = 1;
          } else if (F[(i - c - 1) * W1 + (j - 1)] && emptyAble[i - c - 1]) {
            v = 1;
          }
        }
      }
      F[i * W1 + j] = v;
    }
  }
  if (!F[n * W1 + m]) return { conflict: true };

  const B = Bbuf;
  B[n * W1] = 1;
  for (let j = 1; j <= m; j++) B[n * W1 + j] = 0; // boundary row: 0 blocks in 0 cells only
  for (let i = n - 1; i >= 0; i--) {
    B[i * W1] = B[(i + 1) * W1] && emptyAble[i] ? 1 : 0;
    for (let j = 1; j <= m; j++) {
      let v = 0;
      if (B[(i + 1) * W1 + j] && emptyAble[i]) {
        v = 1;
      } else {
        const c = clue[m - j];
        if (i + c <= n && allFillable(i, i + c)) {
          if (i + c === n) {
            if (j === 1) v = 1;
          } else if (B[(i + c + 1) * W1 + (j - 1)] && emptyAble[i + c]) {
            v = 1;
          }
        }
      }
      B[i * W1 + j] = v;
    }
  }

  const fillable = fillableBuf;
  const emptyable = emptyableBuf;
  fillable.fill(0, 0, n);
  emptyable.fill(0, 0, n);
  for (let p = 0; p < n; p++) {
    if (!emptyAble[p]) continue;
    for (let j = 0; j <= m; j++) {
      if (F[p * W1 + j] && B[(p + 1) * W1 + (m - j)]) {
        emptyable[p] = 1;
        break;
      }
    }
  }
  for (let b = 0; b < m; b++) {
    const c = clue[b];
    for (let s = 0; s + c <= n; s++) {
      // Prefix: first b blocks in [0, s) with cell s-1 empty (separator).
      if (s === 0 ? b !== 0 : !(F[(s - 1) * W1 + b] && emptyAble[s - 1])) continue;
      if (!allFillable(s, s + c)) continue;
      // Suffix: remaining blocks in [s+c+1, n) with cell s+c empty.
      if (s + c === n) {
        if (b !== m - 1) continue;
      } else if (!(emptyAble[s + c] && B[(s + c + 1) * W1 + (m - b - 1)])) {
        continue;
      }
      for (let p = s; p < s + c; p++) fillable[p] = 1;
    }
  }

  const forced = [];
  for (let p = 0; p < n; p++) {
    if (known[p] !== UNKNOWN) continue;
    if (fillable[p] && !emptyable[p]) forced.push([p, FILLED]);
    else if (emptyable[p] && !fillable[p]) forced.push([p, EMPTY]);
    else if (!fillable[p] && !emptyable[p]) return { conflict: true };
  }
  return { conflict: false, forced };
}

// ---- Propagation ----------------------------------------------------------
// Lines are numbered 0..H-1 for rows, H..H+W-1 for columns. Re-solves lines
// from a queue until nothing changes. Returns 0 ok, 1 conflict, 2 budget.
function propagate(g, W, H, rows, cols, startLines) {
  const total = H + W;
  const inQ = new Uint8Array(total);
  const q = [];
  for (const l of startLines) {
    if (!inQ[l]) {
      inQ[l] = 1;
      q.push(l);
    }
  }
  const known = knownBuf;
  let head = 0;
  while (head < q.length) {
    const l = q[head++];
    inQ[l] = 0;
    const isRow = l < H;
    const n = isRow ? W : H;
    const clue = isRow ? rows[l] : cols[l - H];
    if (isRow) {
      for (let i = 0; i < n; i++) known[i] = g[l * W + i];
    } else {
      const c = l - H;
      for (let i = 0; i < n; i++) known[i] = g[i * W + c];
    }
    const res = lineSolve(known.subarray(0, n), clue);
    if (budgetHit) return 2;
    if (res.conflict) return 1;
    for (const [p, v] of res.forced) {
      const idx = isRow ? l * W + p : p * W + (l - H);
      if (g[idx] === UNKNOWN) {
        g[idx] = v;
        const cross = isRow ? H + p : p;
        if (!inQ[cross]) {
          inQ[cross] = 1;
          q.push(cross);
        }
      }
    }
  }
  return 0;
}

function countUnknown(g) {
  let u = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) u++;
  return u;
}

function isComplete(g) {
  return countUnknown(g) === 0;
}

// ---- Probing ---------------------------------------------------------------
// Try one value for one cell on a copy and propagate from its two lines.
// Returns { status, grid }: status 0 ok, 1 contradiction, 2 budget.
function trial(g, cell, value, W, H, rows, cols) {
  const g2 = g.slice();
  g2[cell] = value;
  const r = Math.floor(cell / W);
  const c = cell % W;
  const st = propagate(g2, W, H, rows, cols, [r, H + c]);
  return { status: st, grid: g2 };
}

// Probing on `g` (changed in place, assumed propagated to a fixpoint):
// every unknown cell tried filled and empty; a value that contradicts is
// ruled out (the other value's whole propagated grid is adopted), and cells
// both trials agree on are set. Passes repeat while they move a lot.
// Returns 0 ok/solved/stuck, 1 contradiction, 2 budget out.
function probe(g, W, H, rows, cols) {
  const startWork = workUnits;
  for (let pass = 0; pass < 20; pass++) {
    const unkBefore = countUnknown(g);
    if (unkBefore === 0) return 0;
    let moved = false;
    for (let cell = 0; cell < g.length; cell++) {
      if (g[cell] !== UNKNOWN) continue;
      if (workUnits - startWork > PROBE_BUDGET || budgetHit) return 2;
      const a = trial(g, cell, FILLED, W, H, rows, cols);
      if (a.status === 2) return 2;
      if (a.status === 0 && isComplete(a.grid)) {
        g.set(a.grid);
        return 0;
      }
      const b = trial(g, cell, EMPTY, W, H, rows, cols);
      if (b.status === 2) return 2;
      if (b.status === 0 && isComplete(b.grid)) {
        g.set(b.grid);
        return 0;
      }
      if (a.status === 1 && b.status === 1) return 1;
      if (a.status === 1) {
        g.set(b.grid);
        moved = true;
      } else if (b.status === 1) {
        g.set(a.grid);
        moved = true;
      } else {
        // Both trials consistent: set the cells they agree on.
        const changed = [];
        for (let i = 0; i < g.length; i++) {
          if (g[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            g[i] = a.grid[i];
            changed.push(i);
          }
        }
        if (changed.length > 0) {
          moved = true;
          const sl = [];
          const seen = new Set();
          for (const idx of changed) {
            const r = Math.floor(idx / W);
            const c = idx % W;
            if (!seen.has(r)) {
              seen.add(r);
              sl.push(r);
            }
            if (!seen.has(H + c)) {
              seen.add(H + c);
              sl.push(H + c);
            }
          }
          const st = propagate(g, W, H, rows, cols, sl);
          if (st === 1) return 1;
          if (st === 2) return 2;
          if (isComplete(g)) return 0;
        }
      }
    }
    const unkAfter = countUnknown(g);
    if (!moved) return 0;
    // A pass that barely shrinks the unknown set is unproductive: the
    // reductions either cascade strongly (several percent a pass) or fizzle
    // out. Stop probing this puzzle and save the work budget for the rest.
    if (unkBefore - unkAfter < Math.max(1, Math.floor(unkBefore * 0.01))) return 0;
  }
  return 0;
}

// ---- Depth-first search ----------------------------------------------------
// Most constrained line (fewest unknowns, > 0); returns its first unknown cell.
function pickBranchCell(g, W, H) {
  let bestLine = -1;
  let bestUnknown = Infinity;
  let bestIsRow = true;
  for (let r = 0; r < H; r++) {
    let u = 0;
    for (let c = 0; c < W; c++) if (g[r * W + c] === UNKNOWN) u++;
    if (u > 0 && u < bestUnknown) {
      bestUnknown = u;
      bestLine = r;
      bestIsRow = true;
      if (u === 1) break;
    }
  }
  if (bestUnknown === 1) {
    for (let c = 0; c < W; c++) {
      if (g[bestLine * W + c] === UNKNOWN) return bestLine * W + c;
    }
  }
  for (let c = 0; c < W; c++) {
    let u = 0;
    for (let r = 0; r < H; r++) if (g[r * W + c] === UNKNOWN) u++;
    if (u > 0 && u < bestUnknown) {
      bestUnknown = u;
      bestLine = c;
      bestIsRow = false;
      if (u === 1) break;
    }
  }
  if (bestIsRow) {
    for (let c = 0; c < W; c++) {
      if (g[bestLine * W + c] === UNKNOWN) return bestLine * W + c;
    }
  }
  for (let r = 0; r < H; r++) {
    if (g[r * W + bestLine] === UNKNOWN) return r * W + bestLine;
  }
  return -1;
}

// Iterative DFS (explicit stack, so depth can never overflow the call stack).
// Returns the solved grid, or null if the node/work budget ran out.
function search(g, W, H, rows, cols) {
  const stack = [g];
  let nodes = 0;
  while (stack.length > 0) {
    const cur = stack.pop();
    if (isComplete(cur)) return cur;
    nodes++;
    if (nodes > NODE_CAP || budgetHit) return null;
    const cell = pickBranchCell(cur, W, H);
    if (cell < 0) return null;
    const r = Math.floor(cell / W);
    const c = cell % W;
    // Push EMPTY first so FILLED (density is ~0.5+, slightly likelier) is tried first.
    for (const v of [EMPTY, FILLED]) {
      const g2 = cur.slice();
      g2[cell] = v;
      const st = propagate(g2, W, H, rows, cols, [r, H + c]);
      if (st === 0) stack.push(g2);
      else if (st === 2) return null;
      // st === 1: contradiction, drop this branch.
    }
  }
  return null;
}

function solvePuzzle(puzzle) {
  const { width: W, height: H, rows, cols } = puzzle;
  const g = new Int8Array(W * H).fill(UNKNOWN);
  const allLines = [];
  for (let l = 0; l < H + W; l++) allLines.push(l);
  if (propagate(g, W, H, rows, cols, allLines) === 0) {
    if (isComplete(g)) return g;
    probe(g, W, H, rows, cols);
    if (isComplete(g)) return g;
    if (!budgetHit && countUnknown(g) <= DFS_UNKNOWN_LIMIT) {
      const solved = search(g, W, H, rows, cols);
      if (solved) return solved;
    }
  }
  // Unsolved (budget out or too ambiguous to search): return the partial
  // grid with unknowns as empty, so the instance is still answered in valid
  // format.
  return g;
}

// ---- Parsing / IO ----------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clueOf = (line) => {
    const t = (line ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let r = 0; r < height; r++) rows.push(clueOf(lines[1 + r]));
  for (let c = 0; c < width; c++) cols.push(clueOf(lines[1 + height + c]));
  return { width, height, rows, cols };
}

function main() {
  const ids = readdirSync(INPUT_DIR).sort();
  const puzzles = [];
  for (const id of ids) {
    try {
      const text = readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8');
      const p = parsePuzzle(text);
      if (!Number.isFinite(p.width) || !Number.isFinite(p.height)) continue;
      puzzles.push({ id, ...p });
    } catch {
      // Unreadable instance: leave it without an answer file.
    }
  }
  // Small puzzles first: they bank quickly and leave the big ones the budget.
  puzzles.sort((a, b) => a.width * a.height - b.width * b.height || (a.id < b.id ? -1 : 1));
  for (const p of puzzles) {
    const solved = solvePuzzle(p);
    const lines = [];
    for (let r = 0; r < p.height; r++) {
      let row = '';
      for (let c = 0; c < p.width; c++) {
        row += solved[r * p.width + c] === FILLED ? '#' : '.';
      }
      lines.push(row);
    }
    mkdirSync(join(OUTPUT_DIR, p.id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, p.id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
