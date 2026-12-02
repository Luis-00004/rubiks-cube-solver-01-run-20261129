// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from
// scratch for make.fun's rubiks-cube-solver-01-run-20261129 bounty.
//
// One program answers 10 instances in a single run: it reads /input/<id>/cube.txt
// (a 54-letter facelet string, Kociemba order U,R,F,D,L,B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
//
// Method
// ------
// Phase 1 drives the cube into the subgroup G1 = <U, D, R2, F2, L2, B2> (edges and
// corners oriented, the four middle-slice edges back in the middle slice), tracked
// with three coordinates: corner twist (2187), edge flip (2048) and the middle-slice
// edge positions (495). Phase 2 solves inside G1 with the corner permutation
// (40320), the U/D-edge permutation (40320) and the middle-slice permutation (24).
// Both phases run iterative-deepening A* against pruning tables built once at
// start-up by breadth-first search (slice+flip, slice+twist and flip+twist for
// phase 1; the three phase-2 coordinates for phase 2). The search keeps every
// phase-1 solution it meets and tries phase 2 on each, keeping the shortest
// total. v2: the flip+twist table and a 6000-solution cap per phase-1 depth
// (v1's 1500 cut off before the good G1 states: the better solutions sit at
// solution index 1893-5467 per depth).
//
// Determinism: the search is cut off by node budgets only — fixed counts shared
// deterministically across the ten instances. The program never reads the wall
// clock, never uses Math.random, and enumerates moves in one fixed order, so two
// executions write byte-identical outputs. (Nodes counted are expanded nodes;
// children pruned by the parent-side check never enter the recursion, which
// only changes what the fixed count measures, not determinism.)
//
// Node 22, no dependencies, no network, no install. Plain JavaScript only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ the cube
// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges). Corners URF, UFL,
// ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL,
// BL, BR. A face turn is a permutation plus an orientation change; the six turns
// below are the cube's definition (the kit's subject cube), in the order U R F D L B.
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// A move number is face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet indices of each corner / edge position in the 54-letter string.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a facelet string names, or null when it names no cube.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply one basic face turn to a cubie cube, in place.
function turnCube(c, face) {
  const b = BASIC[face];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + b.eo[to]) % 2;
  }
  c.cp = cp;
  c.co = co;
  c.ep = ep;
  c.eo = eo;
  return c;
}

// Apply move number m (face * 3 + power) to a cubie cube, in place.
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnCube(c, face);
  return c;
}

function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// ------------------------------------------------------------------ combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n][k] = 0;
    else if (k === 0 || k === n) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// ------------------------------------------------------------------ coordinates
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
// The slice coordinate of the solved cube: the four middle-slice edges sit at
// positions 8..11, whose combination rank is 494 (not 0 — the rank counts the
// positions, and the solved positions are the last four). Phase 1 aims at this.
const SLICE_SOLVED = 494;
const N_C6 = 20160;
const N_E6 = 20160;
const N_SP = 24;

const twistOf = (c) => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
};
const flipOf = (c) => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
};
// Rank of the set of positions holding the four middle-slice edges (FR, FL, BL, BR).
const sliceOf = (c) => {
  let rank = 0;
  let k = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (c.ep[pos] >= 8) {
      rank += CNK[pos][k + 1];
      k++;
    }
  }
  return rank;
};
// Factorial rank of a permutation array (values 0..n-1).
const permRank = (p, n) => {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) k++;
    rank += k * FACT[n - 1 - i];
  }
  return rank;
};
// Rank of the four middle-slice edges among positions 8..11.
const slicePermOf = (c) => permRank(c.ep.slice(8, 12).map((e) => e - 8), 4);

// Rank of the six corners URF..DLF (0..5) among the eight corner positions:
// combination part (which six positions) * 720 + permutation part.
const corner6Of = (c) => {
  let comb = 0;
  let k = 0;
  const seq = [];
  for (let pos = 0; pos < 8; pos++) {
    if (c.cp[pos] < 6) {
      comb += CNK[pos][k + 1];
      seq.push(c.cp[pos]);
      k++;
    }
  }
  return comb * 720 + permRank(seq, 6);
};
// Rank of the six edges UR..DF (0..5) among the eight U/D edge positions.
const edge6Of = (c) => {
  let comb = 0;
  let k = 0;
  const seq = [];
  for (let pos = 0; pos < 8; pos++) {
    if (c.ep[pos] < 6) {
      comb += CNK[pos][k + 1];
      seq.push(c.ep[pos]);
      k++;
    }
  }
  return comb * 720 + permRank(seq, 6);
};
// Parity of the corner permutation (0 even, 1 odd).
const cornerParityOf = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// Unrank a 6-of-8 combination (rank 0..27) into six ascending positions.
function comb6Unrank(rank) {
  const chosen = [];
  let r = rank;
  for (let k = 5; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= r) p++;
    r -= CNK[p][k + 1];
    chosen[k] = p;
  }
  return chosen;
}
function setCorner6(c, v) {
  const perm = v % 720;
  const chosen = comb6Unrank((v / 720) | 0);
  const p6 = [0, 0, 0, 0, 0, 0];
  permUnrank(perm, 6, p6);
  let ci = 0;
  let ri = 6;
  for (let pos = 0; pos < 8; pos++) {
    if (ci < 6 && chosen[ci] === pos) {
      c.cp[pos] = p6[ci];
      ci++;
    } else {
      c.cp[pos] = ri;
      ri++;
    }
    c.co[pos] = 0;
  }
}
function setEdge6(c, v) {
  const perm = v % 720;
  const chosen = comb6Unrank((v / 720) | 0);
  const p6 = [0, 0, 0, 0, 0, 0];
  permUnrank(perm, 6, p6);
  let ei = 0;
  let ri = 6;
  for (let pos = 0; pos < 8; pos++) {
    if (ei < 6 && chosen[ei] === pos) {
      c.ep[pos] = p6[ei];
      ei++;
    } else {
      c.ep[pos] = ri;
      ri++;
    }
    c.eo[pos] = 0;
  }
  for (let i = 0; i < 4; i++) {
    c.ep[8 + i] = 8 + i;
    c.eo[8 + i] = 0;
  }
}
// Unrank a permutation of 0..n-1 into array p.
function permUnrank(rank, n, p) {
  const avail = [];
  for (let i = 0; i < n; i++) avail[i] = i;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (rank / f) | 0;
    rank -= k * f;
    p[i] = avail[k];
    avail.splice(k, 1);
  }
}

function setTwist(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    parity += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function setFlip(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    parity += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
}
function setSlice(c, rank) {
  const chosen = [];
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (CNK[p + 1][k + 1] <= rank) p++;
    rank -= CNK[p][k + 1];
    chosen[k] = p;
  }
  const rest = [];
  for (let i = 0; i < 8; i++) rest[i] = i;
  let e = 0;
  let r = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (e < 4 && chosen[e] === pos) {
      c.ep[pos] = 8 + e;
      e++;
    } else {
      c.ep[pos] = rest[r++];
    }
    c.eo[pos] = 0;
  }
}
function setSlicePerm(c, rank) {
  const p = [0, 0, 0, 0];
  permUnrank(rank, 4, p);
  for (let i = 0; i < 8; i++) {
    c.ep[i] = i;
    c.eo[i] = 0;
  }
  for (let i = 0; i < 4; i++) {
    c.ep[8 + i] = 8 + p[i];
    c.eo[8 + i] = 0;
  }
}

// ------------------------------------------------------------------ move tables
// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

const T = {};
function buildMoveTables() {
  const c = solvedCube();
  T.twist = new Int32Array(N_TWIST * 18);
  for (let i = 0; i < N_TWIST; i++) {
    setTwist(c, i);
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      setTwist(d, i);
      applyMove(d, m);
      T.twist[i * 18 + m] = twistOf(d);
    }
  }
  T.flip = new Int32Array(N_FLIP * 18);
  for (let i = 0; i < N_FLIP; i++) {
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      setFlip(d, i);
      applyMove(d, m);
      T.flip[i * 18 + m] = flipOf(d);
    }
  }
  T.slice = new Int32Array(N_SLICE * 18);
  for (let i = 0; i < N_SLICE; i++) {
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      setSlice(d, i);
      applyMove(d, m);
      T.slice[i * 18 + m] = sliceOf(d);
    }
  }
  // Phase-2 move tables: the six URF..DLF corners, the six UR..DF edges and the
  // four middle-slice edges, over the ten phase-2 moves only.
  T.c6 = new Int32Array(N_C6 * 10);
  for (let i = 0; i < N_C6; i++) {
    for (let k = 0; k < 10; k++) {
      const d = solvedCube();
      setCorner6(d, i);
      applyMove(d, MOVES2[k]);
      T.c6[i * 10 + k] = corner6Of(d);
    }
  }
  T.e6 = new Int32Array(N_E6 * 10);
  for (let i = 0; i < N_E6; i++) {
    for (let k = 0; k < 10; k++) {
      const d = solvedCube();
      setEdge6(d, i);
      applyMove(d, MOVES2[k]);
      T.e6[i * 10 + k] = edge6Of(d);
    }
  }
  T.sp = new Int32Array(N_SP * 10);
  for (let i = 0; i < N_SP; i++) {
    for (let k = 0; k < 10; k++) {
      const d = solvedCube();
      setSlicePerm(d, i);
      applyMove(d, MOVES2[k]);
      T.sp[i * 10 + k] = slicePermOf(d);
    }
  }
  // Parity change of each phase-2 move on the corner permutation.
  T.parMove = new Uint8Array(10);
  for (let k = 0; k < 10; k++) {
    const d = solvedCube();
    applyMove(d, MOVES2[k]);
    T.parMove[k] = cornerParityOf(d);
  }
}

// ------------------------------------------------------------------ pruning tables (BFS)
function bfsPruning(size, nMoves, next, start = 0) {
  const table = new Uint8Array(size).fill(255);
  table[start] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const t = next(s, m);
      if (table[t] === 255) {
        table[t] = d;
        queue[tail++] = t;
      }
    }
  }
  return table;
}

function buildPruningTables() {
  // Phase 1: (slice, flip) and (slice, twist), indexed flip * 495 + slice and
  // twist * 495 + slice. Each entry is a lower bound on the phase-1 distance.
  // The BFS starts at the solved state (flip/twist 0, slice SLICE_SOLVED).
  T.sliceFlip = bfsPruning(N_SLICE * N_FLIP, 18, (s, m) => {
    const flip = (s / N_SLICE) | 0;
    const slice = s % N_SLICE;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  }, SLICE_SOLVED);
  T.sliceTwist = bfsPruning(N_SLICE * N_TWIST, 18, (s, m) => {
    const twist = (s / N_SLICE) | 0;
    const slice = s % N_SLICE;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  }, SLICE_SOLVED);
  // Phase 2: two combined tables, (slice perm, edge-6, corner parity) and
  // (slice perm, corner-6, corner parity), each 24 * 20160 * 2 entries, over
  // the ten phase-2 moves. Together they pin the whole G1 state, so their max
  // is a far stronger lower bound than the three coordinates apart.
  const idxA = (sp, e6, par) => (sp * N_E6 + e6) * 2 + par;
  const idxB = (sp, c6, par) => (sp * N_C6 + c6) * 2 + par;
  T.p2a = bfsPruning(N_SP * N_E6 * 2, 10, (s, k) => {
    const par = s % 2;
    const e6 = ((s / 2) | 0) % N_E6;
    const sp = ((s / 2 / N_E6) | 0);
    return idxA(T.sp[sp * 10 + k], T.e6[e6 * 10 + k], par ^ T.parMove[k]);
  });
  T.p2b = bfsPruning(N_SP * N_C6 * 2, 10, (s, k) => {
    const par = s % 2;
    const c6 = ((s / 2) | 0) % N_C6;
    const sp = ((s / 2 / N_C6) | 0);
    return idxB(T.sp[sp * 10 + k], T.c6[c6 * 10 + k], par ^ T.parMove[k]);
  });
}


// A third phase-1 pruning table: (edge flip, corner twist) combined, 2048 * 2187
// entries, built once by BFS. The two slice tables bound the distance through
// the slice coordinate; this one bounds it through the two orientations
// together, which is strictly stronger where the slice is nearly solved but
// the orientations are not. On the practice set it cuts phase-1 enumeration
// nodes ~2.5x (measured: the five 21-move instances reach 19-20 moves at
// 3.4-16.0M nodes instead of 9.3-40.3M). Costs ~1.5 s of start-up.
function buildFlipTwist() {
  const size = N_FLIP * N_TWIST;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const flip = (s / N_TWIST) | 0;
    const twist = s % N_TWIST;
    const d = table[s] + 1;
    const fb = flip * 18;
    const tb = twist * 18;
    for (let m = 0; m < 18; m++) {
      const t = T.flip[fb + m] * N_TWIST + T.twist[tb + m];
      if (table[t] === 255) {
        table[t] = d;
        queue[tail++] = t;
      }
    }
  }
  return table;
}
// Moves allowed after a move of face `last` (6 = start): never the same face
// twice running, and opposite faces only in the order U D, R L, F B.
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last < 7; last++) {
  const a = [];
  const b = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) a.push(face * 3 + p);
    }
  }
  for (let k = 0; k < 10; k++) {
    const face = (MOVES2[k] / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) b.push(k);
  }
  NEXT1[last] = a;
  NEXT2[last] = b;
}

// ------------------------------------------------------------------ search
// Budgets are fixed node counts, identical for every instance, so the search is
// fully deterministic. Tuned so the whole set of ten stays well inside the
// 60-second wall on one CPU while still finding short solutions. Phase 2 gets
// its own per-solution cap, so one hard phase-1 solution can never eat the
// budget a dozen easy ones would have used.
const NODES_PER_INSTANCE = 12000000;
const P2_NODES_PER_SOLUTION = 120000;
const MAX_SOLUTIONS_PER_DEPTH = 6000;
// v3: depth 14 (was 13). The v2 flip+twist table cut phase-1 nodes ~2.5x, so the
// oracle's d1=14 improvement for i002 (19 moves, needed 34M nodes pre-table)
// is now reachable inside the unchanged 12M budget: i002 20 -> 19 moves.
const MAX_PHASE1_DEPTH = 14;
const ACCEPT_UP_TO = 22; // first pass: only accept solutions of at most this length

function solveCube(start) {
  const flip0 = flipOf(start);
  const twist0 = twistOf(start);
  const slice0 = sliceOf(start);
  const path = new Int8Array(64);
  let best = null;
  let bestLen = ACCEPT_UP_TO + 1;
  let nodes = 0;
  let stopped = false;
  let p2nodes = 0;
  let p2capped = false;
  let solutionsThisDepth = 0;
  // Phase-1 solutions that reach the same G1 state (and end on the same face)
  // share the same phase-2 options, so phase 2 is tried once per state.
  let seenStates = new Set();

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[flip * N_SLICE + slice], T.sliceTwist[twist * N_SLICE + slice], T.flipTwist[flip * N_TWIST + twist]);
  const dist2 = (sp, c6, e6, par) =>
    Math.max(T.p2a[(sp * N_E6 + e6) * 2 + par], T.p2b[(sp * N_C6 + c6) * 2 + par]);

  function phase2(depth, togo, sp, c6, e6, par, lastFace) {
    if (++nodes > NODES_PER_INSTANCE) {
      stopped = true;
      return false;
    }
    if (++p2nodes > P2_NODES_PER_SOLUTION) {
      p2capped = true;
      return false;
    }
    if (togo === 0) return sp === 0 && c6 === 0 && e6 === 0 && par === 0;
    if (dist2(sp, c6, e6, par) > togo) return false;
    const next = NEXT2[lastFace];
    for (let n = 0; n < next.length; n++) {
      const k = next[n];
      const m = MOVES2[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.sp[sp * 10 + k],
          T.c6[c6 * 10 + k],
          T.e6[e6 * 10 + k],
          par ^ T.parMove[k],
          (m / 3) | 0,
        )
      )
        return true;
      if (stopped || p2capped) return false;
    }
    return false;
  }

  // Try phase 2 from a phase-1 solution of length d1. The phase-2 coordinates
  // are replayed from the start cube along the phase-1 path.
  function startPhase2(d1) {
    const c = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const sp = slicePermOf(c);
    const c6 = corner6Of(c);
    const e6 = edge6Of(c);
    const par = cornerParityOf(c);
    const lastFace = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const key = ((((sp * N_C6 + c6) * N_E6 + e6) * 2 + par) * 7 + lastFace);
    if (seenStates.has(key)) return;
    seenStates.add(key);
    const d2min = dist2(sp, c6, e6, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      p2nodes = 0;
      p2capped = false;
      if (phase2(d1, d2, sp, c6, e6, par, lastFace)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stopped || p2capped) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, lastFace) {
    if (stopped || solutionsThisDepth >= MAX_SOLUTIONS_PER_DEPTH) return;
    if (++nodes > NODES_PER_INSTANCE) {
      stopped = true;
      return;
    }
    if (togo === 0) {
      if (flip === 0 && twist === 0 && slice === SLICE_SOLVED && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        solutionsThisDepth++;
        startPhase2(depth);
      }
      return;
    }
    // No dist1 check here: the top-level call starts at d1min and the
    // parent-side check below guarantees dist1 <= togo for every recursion.
    const next = NEXT1[lastFace];
    for (let n = 0; n < next.length; n++) {
      const m = next[n];
      const nf = T.flip[flip * 18 + m];
      const nt = T.twist[twist * 18 + m];
      const ns = T.slice[slice * 18 + m];
      if (T.sliceFlip[nf * N_SLICE + ns] > togo - 1) continue;
      if (T.sliceTwist[nt * N_SLICE + ns] > togo - 1) continue;
      if (T.flipTwist[nf * N_TWIST + nt] > togo - 1) continue;
      path[depth] = m;
      phase1(depth + 1, togo - 1, nf, nt, ns, (m / 3) | 0);
      if (stopped || solutionsThisDepth >= MAX_SOLUTIONS_PER_DEPTH) return;
    }
  }

  const d1min = dist1(flip0, twist0, slice0);
  for (let d1 = d1min; d1 <= MAX_PHASE1_DEPTH && d1 < bestLen && !stopped; d1++) {
    solutionsThisDepth = 0;
    seenStates = new Set();
    phase1(0, d1, flip0, twist0, slice0, 6);
  }

  // Fallback: if nothing of at most ACCEPT_UP_TO moves was found (not expected
  // for 16–18-move scrambles), spend a fresh budget accepting a longer
  // solution rather than none.
  if (best === null) {
    bestLen = 31;
    nodes = 0;
    stopped = false;
    for (let d1 = d1min; d1 <= MAX_PHASE1_DEPTH && d1 < bestLen && !stopped; d1++) {
      solutionsThisDepth = 0;
      seenStates = new Set();
      phase1(0, d1, flip0, twist0, slice0, 6);
    }
  }
  return best;
}

// ------------------------------------------------------------------ driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();
T.flipTwist = buildFlipTwist();

for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(cube);
  } catch {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
