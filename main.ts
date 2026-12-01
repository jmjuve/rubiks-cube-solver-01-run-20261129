// Rubik's Cube solver for rubiks-cube-solver-01-run-20261129.
// Own implementation of Kociemba's two-phase algorithm, written from scratch:
// own cubie model, own combinatorial coordinates, own move/pruning tables built
// at runtime by BFS, own iterative-deepening IDA* search. No clock is read and
// no randomness is used: every search is cut off by a fixed node count, so two
// runs on the same inputs write byte-identical outputs.
//
// Strategy per cube: (A) find a first solution of at most 22 moves, so every
// cube is always answered; (B) keep searching, seeded with that best length,
// for strictly shorter solutions until a fixed per-cube node budget is spent.
// The house baseline stops at (A); the improvement pass is what beats it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- cubie cube
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11). A quarter turn is the permutation of the cubies plus
// the orientation twist it adds, as the geometry of the cube dictates.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;
const TURN = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  quarter(f) {
    const t = TURN[f];
    const cp = new Array(8); const co = new Array(8);
    const ep = new Array(12); const eo = new Array(12);
    for (let i = 0; i < 8; i++) { cp[i] = this.cp[t.cp[i]]; co[i] = (this.co[t.cp[i]] + t.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { ep[i] = this.ep[t.ep[i]]; eo[i] = (this.eo[t.ep[i]] + t.eo[i]) % 2; }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m) { const n = (m % 3) + 1; for (let k = 0; k < n; k++) this.quarter((m / 3) | 0); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

// Facelet geometry: the facelet indices of each corner/edge position, and the
// colour letters of each cubie, in Kociemba facelet order (faces U R F D L B).
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const b = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === a && cc[2] === b);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- combinatorics
const CNK = (() => {
  const t = [];
  for (let n = 0; n <= 12; n++) { t[n] = []; for (let k = 0; k <= 12; k++) t[n][k] = 0; }
  for (let n = 0; n <= 12; n++) { t[n][0] = 1; t[n][n] = 1; for (let k = 1; k < n; k++) t[n][k] = t[n - 1][k - 1] + t[n - 1][k]; }
  return t;
})();
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
// Colex rank of sorted positions p[0]<...<p[k-1]: sum C(p[i], i+1). With
// fromEnd, positions are counted from the far end, so the solved placement
// (tracked pieces in the last slots) ranks 0.
function combRank(pos, nSlots, fromEnd) {
  const k = pos.length; let r = 0;
  for (let i = 0; i < k; i++) {
    const p = fromEnd ? (nSlots - 1 - pos[k - 1 - i]) : pos[i];
    r += CNK[p][i + 1];
  }
  return r;
}
function combUnrank(nSlots, k, rank, fromEnd) {
  const q = new Array(k); let r = rank;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (p + 1 <= nSlots - 1 && CNK[p + 1][i + 1] <= r) p++;
    q[i] = p; r -= CNK[p][i + 1];
  }
  if (!fromEnd) return q;
  const pos = new Array(k);
  for (let i = 0; i < k; i++) pos[i] = nSlots - 1 - q[k - 1 - i];
  return pos;
}
// Lehmer-code rank of `seq` relative to `sorted`; inverse below.
function permRank(seq, sorted) {
  const rest = sorted.slice(); let r = 0;
  for (let i = 0; i < seq.length; i++) {
    const j = rest.indexOf(seq[i]); r = r * (seq.length - i) + j; rest.splice(j, 1);
  }
  return r;
}
function permUnrank(k, rank, sorted) {
  const rest = sorted.slice(); const out = new Array(k);
  const digits = new Array(k); let rr = rank;
  for (let i = k - 1; i >= 0; i--) { digits[i] = rr % (k - i); rr = (rr / (k - i)) | 0; }
  for (let i = 0; i < k; i++) out[i] = rest.splice(digits[i], 1)[0];
  return out;
}

// A permutation coordinate: where a chosen set of pieces sits (combination
// rank) and in which order (permutation rank). `perm` is the cube's cp or ep.
function makePermCoord(pieces, nSlots, fromEnd) {
  const k = pieces.length;
  const nPerm = FACT[k];
  const size = CNK[nSlots][k] * nPerm;
  const pieceSet = new Set(pieces);
  const restPieces = [];
  for (let s = 0; s < nSlots; s++) if (!pieceSet.has(s)) restPieces.push(s);
  return {
    size,
    get(perm) {
      const pos = []; const seq = [];
      for (let s = 0; s < nSlots; s++) if (pieceSet.has(perm[s])) { pos.push(s); seq.push(perm[s]); }
      return combRank(pos, nSlots, fromEnd) * nPerm + permRank(seq, pieces);
    },
    set(cube, index, isCorner) {
      const comb = (index / nPerm) | 0; const pr = index % nPerm;
      const pos = combUnrank(nSlots, k, comb, fromEnd);
      const seq = permUnrank(k, pr, pieces);
      const next = new Array(nSlots).fill(-1);
      for (let j = 0; j < k; j++) next[pos[j]] = seq[j];
      let ri = 0;
      for (let s = 0; s < nSlots; s++) if (next[s] === -1) next[s] = restPieces[ri++];
      if (isCorner) cube.cp = next; else cube.ep = next;
      return cube;
    },
  };
}

// Twist (base-3 of the first seven corner orientations) and flip (base-2 of
// the first eleven edge orientations); the last orientation follows from the
// orientation sum.
const twistCoord = {
  size: 2187,
  get(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; },
  set(cube, v) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) { cube.co[i] = v % 3; parity += v % 3; v = (v / 3) | 0; }
    cube.co[7] = (3 - (parity % 3)) % 3;
    return cube;
  },
};
const flipCoord = {
  size: 2048,
  get(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; },
  set(cube, v) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) { cube.eo[i] = v % 2; parity += v % 2; v = (v / 2) | 0; }
    cube.eo[11] = (2 - (parity % 2)) % 2;
    return cube;
  },
};
const frtobrCoord = makePermCoord([8, 9, 10, 11], 12, true);      // slice edges, 11880
const urftodlfCoord = makePermCoord([0, 1, 2, 3, 4, 5], 8, false); // corners, 20160
const urtoulCoord = makePermCoord([0, 1, 2], 12, false);           // edges, 1320
const ubToDfCoord = makePermCoord([3, 4, 5], 12, false);           // edges, 1320
const urtodfCoord = makePermCoord([0, 1, 2, 3, 4, 5], 8, false);   // edges in U/D slots (G1 only), 20160

function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_SLICE = 495; // combinations of 4 slice-edge slots among 12
const N_SLICE2 = 24; // permutations of the 4 slice edges within their slots
// Phase 2 moves: U U2 U' R2 F2 D D2 D' L2 B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Corner parity flips on odd quarter turns of R, F, L, B (not on U/D halves).
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
// Moves allowed after a move of face `last` (6 = none): never the same face
// twice running, opposite faces only in the order U D, R L, F B.
function nextMoves(last, moves2only) {
  const out = [];
  const pool = moves2only ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  for (const m of pool) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = []; const NEXT2 = [];
for (let l = 0; l < 7; l++) { NEXT1[l] = nextMoves(l, false); NEXT2[l] = nextMoves(l, true); }

const T = {};
// Move table for a permutation coordinate: for every value, set a
// representative cube, step through the three powers of each face turn, and
// read the coordinate back. A fourth quarter turn restores the representative.
function buildMoveTable(coord, isCorner) {
  const table = new Int32Array(coord.size * 18);
  for (let i = 0; i < coord.size; i++) {
    const rep = new Cube();
    coord.set(rep, i, isCorner);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        rep.quarter(f);
        const v = coord.get(isCorner ? rep.cp : rep.ep);
        table[i * 18 + f * 3 + p] = (v < 0 || v >= coord.size) ? -1 : v;
      }
      rep.quarter(f);
    }
  }
  return table;
}
function buildOriTable(coord) {
  const table = new Int32Array(coord.size * 18);
  for (let i = 0; i < coord.size; i++) {
    const rep = new Cube();
    coord.set(rep, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) { rep.quarter(f); table[i * 18 + f * 3 + p] = coord.get(rep); }
      rep.quarter(f);
    }
  }
  return table;
}
// Breadth-first pruning table: distance from 0 following `moves`, where
// `next(i, m)` gives the neighbour index. Queue-based, deterministic.
function pruningTable(size, moves, next) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0; let tail = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (j >= 0 && j < size && dist[j] === 255) { dist[j] = d; queue[tail++] = j; }
    }
  }
  return dist;
}

function initTables() {
  if (T.ready) return;
  T.twist = buildOriTable(twistCoord);
  T.flip = buildOriTable(flipCoord);
  T.frtobr = buildMoveTable(frtobrCoord, false);
  T.urftodlf = buildMoveTable(urftodlfCoord, true);
  T.urtoul = buildMoveTable(urtoulCoord, false);
  T.ubToDf = buildMoveTable(ubToDfCoord, false);
  T.urtodf = buildMoveTable(urtodfCoord, false);
  // Merge URtoUL x UBtoDF -> URtoDF (or -1 when the two placements clash on
  // a slot, or place a piece outside the U/D slots: only G1-reachable pairs
  // are ever looked up). Placements are precomputed once; the double loop
  // below is plain integer arithmetic, no cube objects.
  const placeOf = (pieces, size) => {
    const pos = new Int8Array(size * 3); const seq = new Int8Array(size * 3);
    for (let i = 0; i < size; i++) {
      const p = combUnrank(12, 3, (i / 6) | 0, false);
      const s = permUnrank(3, i % 6, pieces);
      for (let j = 0; j < 3; j++) { pos[i * 3 + j] = p[j]; seq[i * 3 + j] = s[j]; }
    }
    return { pos, seq };
  };
  const px = placeOf([0, 1, 2], 1320);
  const py = placeOf([3, 4, 5], 1320);
  const slots = new Int8Array(6); const pcs = new Int8Array(6);
  T.merge = new Int32Array(1320 * 1320);
  for (let x = 0; x < 1320; x++) {
    for (let y = 0; y < 1320; y++) {
      let idx = -1;
      const ax0 = px.pos[x * 3], ax1 = px.pos[x * 3 + 1], ax2 = px.pos[x * 3 + 2];
      const ay0 = py.pos[y * 3], ay1 = py.pos[y * 3 + 1], ay2 = py.pos[y * 3 + 2];
      if (ax0 < 8 && ax1 < 8 && ax2 < 8 && ay0 < 8 && ay1 < 8 && ay2 < 8) {
        // Merge the two ascending slot triples, rejecting a shared slot.
        let i = 0; let j = 0; let k = 0; let dup = false;
        const tx = [ax0, ax1, ax2]; const ty = [ay0, ay1, ay2];
        const sx = [px.seq[x * 3], px.seq[x * 3 + 1], px.seq[x * 3 + 2]];
        const sy = [py.seq[y * 3], py.seq[y * 3 + 1], py.seq[y * 3 + 2]];
        while (k < 6) {
          if (j === 3 || (i < 3 && tx[i] < ty[j])) { slots[k] = tx[i]; pcs[k] = sx[i]; i++; }
          else if (i === 3 || ty[j] < tx[i]) { slots[k] = ty[j]; pcs[k] = sy[j]; j++; }
          else { dup = true; break; }
          k++;
        }
        if (!dup) {
          let comb = 0;
          for (let q = 0; q < 6; q++) comb += CNK[slots[q]][q + 1];
          let perm = 0;
          for (let q = 0; q < 6; q++) {
            let c = 0;
            for (let r = q + 1; r < 6; r++) if (pcs[r] < pcs[q]) c++;
            perm = perm * (6 - q) + c;
          }
          idx = comb * 720 + perm;
        }
      }
      T.merge[x * 1320 + y] = idx;
    }
  }
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  // The slice combination after a move depends only on the combination
  // before it, so the representative with slice permutation 0 is exact.
  T.sliceTwist = pruningTable(N_SLICE * 2187, all, (i, m) => {
    const slice = i % N_SLICE; const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE * 2048, all, (i, m) => {
    const slice = i % N_SLICE; const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceUrfParity = pruningTable(N_SLICE2 * 20160 * 2, MOVES2, (i, m) => {
    const parity = i % 2; const slice = ((i / 2) | 0) % N_SLICE2; const c = ((i / 2 / N_SLICE2) | 0);
    return (T.urftodlf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceUrParity = pruningTable(N_SLICE2 * 20160 * 2, MOVES2, (i, m) => {
    const parity = i % 2; const slice = ((i / 2) | 0) % N_SLICE2; const c = ((i / 2 / N_SLICE2) | 0);
    return (T.urtodf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- search
// Node budgets: fixed counts, never the clock.
const IMPROVE_NODES = 25000000;
const FIRST_NODES = 100000000;

function solveCube(cube) {
  initTables();
  const flip0 = flipCoord.get(cube);
  const twist0 = twistCoord.get(cube);
  const frtobr0 = frtobrCoord.get(cube.ep);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = urftodlfCoord.get(cube.cp);
  const urtoul0 = urtoulCoord.get(cube.ep);
  const ubToDf0 = ubToDfCoord.get(cube.ep);

  const path = new Int8Array(64);
  let spent = 0;
  let budget = FIRST_NODES;
  let stop = false;
  let best = null;
  let bestLen = 23; // only totals strictly below this are accepted

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceUrParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceUrfParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > budget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m], T.frtobr[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  // At a phase-1 leaf (path[0..d1) reaches G1), replay the path to get the
  // phase-2 coordinates and try phase 2 at increasing depth. Records a new
  // best when the total is strictly shorter; returns true when it did.
  function tryPhase2(d1) {
    let urftodlf = urftodlf0; let frtobr = frtobr0; let parity = parity0;
    let urtoul = urtoul0; let ubToDf = ubToDf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubToDf = T.ubToDf[ubToDf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 1320 + ubToDf];
    if (urtodf < 0) return false;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        // d2 ascends, so the first success for this leaf is its shortest;
        // record it and stop trying longer depths for this leaf.
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  // Phase 1: iterative deepening to G1. `firstOnly` stops at the first leaf
  // that yields a solution; otherwise every leaf is tried (improvement).
  function phase1(depth, togo, flip, twist, slice, last, firstOnly) {
    if (++spent > budget) { stop = true; return false; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        // Improvement mode keeps enumerating after a shorter solution is
        // found; first-solution mode stops at once.
        if (tryPhase2(depth) && firstOnly) return true;
      }
      return false;
    }
    if (dist1(flip, twist, slice) > togo) return false;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.frtobr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0, firstOnly)) return true;
      if (stop) return false;
    }
    return false;
  }

  // Pass A: first solution of at most 22 moves (24 as a fallback cap).
  for (let cap = 23; cap <= 25 && best === null; cap++) {
    bestLen = cap; spent = 0; stop = false; budget = FIRST_NODES;
    for (let d1 = 0; d1 < cap && !stop; d1++) {
      if (phase1(0, d1, flip0, twist0, slice0, 6, true)) break;
    }
  }
  if (best === null) return null;
  // Pass B: keep searching for strictly shorter solutions, fixed budget.
  spent = 0; stop = false; budget = IMPROVE_NODES;
  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6, false);
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(cube) ?? [];
  } catch { moves = []; }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
