// Rubik's Cube solver — Kociemba two-phase, written from scratch in this session.
// Node 22, stdlib only. Deterministic: every search is bounded by NODE COUNT,
// never by the wall clock; no Date, no Math.random, no network, no file reads
// outside /input and /output. Strategy: phase 1 reduces the cube to the G1
// subgroup (oriented corners/edges, slice edges in the slice); phase 2 solves
// inside G1. The search keeps the best solution found across three axes
// (U/D, F/B, R/L as the phase-1 axis) and deepens by node budget until it
// cannot improve, so the answer is the best two-phase solution the budget
// reaches, not merely the first one under 22 moves.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corner positions URF UFL ULB UBR DFR DLF DBL DRB; edge positions
// UR UF UL UB DR DF DL DB FR FL BL BR. These six face turns are the cube's
// own move definitions (quarter turns, cubejs convention: newCp[to] =
// oldCp[cp[to]], newCo[to] = (oldCo[cp[to]] + co[to]) % 3, same for edges).
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet indices of each corner (U/D facelet first) and each edge.
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3991680, 479001600];
// Binomial coefficients C[n][k] for n <= 12.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// ---- cubie state helpers (plain arrays, reused scratch below) ----
const _cp = new Array(8), _co = new Array(8), _ep = new Array(12), _eo = new Array(12);
function applyFace(cp, co, ep, eo, f, times) {
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < 8; i++) { _cp[i] = cp[CP[f][i]]; _co[i] = (co[CP[f][i]] + CO[f][i]) % 3; }
    for (let i = 0; i < 12; i++) { _ep[i] = ep[EP[f][i]]; _eo[i] = (eo[EP[f][i]] + EO[f][i]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = _cp[i]; co[i] = _co[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = _ep[i]; eo[i] = _eo[i]; }
  }
}
function applyMoveNum(cp, co, ep, eo, m) { applyFace(cp, co, ep, eo, (m / 3) | 0, (m % 3) + 1); }

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CF[i][(ori + 1) % 3]], c2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CC[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EC[c.ep[i]][n];
  return out.join('');
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---- coordinates ----
// twist: sum co[i]*3^i, i<7 (co[7] is forced). flip: sum eo[i]*2^i, i<11.
// slice: (combination rank of the 4 slice-edge positions among 12)*24 +
// Lehmer rank of the slice pieces in position order. cp: Lehmer rank of the
// corner permutation. ep: Lehmer rank of the 8 UD edges in positions 0..7.
// sp: Lehmer rank of the 4 slice pieces in positions 8..11 (G1 only).
function lehmer(arr, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function unlehmer(rank, n, out) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i], q = (rank / f) | 0;
    out[i] = pool[q]; pool.splice(q, 1); rank -= q * f;
  }
}
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + eo[i]; return t; }
function sliceOf(ep) {
  const pos = [], pcs = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { pos.push(i); pcs.push(ep[i] - 8); }
  const comb = CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
  return (494 - comb) * 24 + lehmer(pcs, 4); // solved (slice edges home) is 0
}
function cpOf(cp) { return lehmer(cp, 8); }
function epOf(ep) { return lehmer(ep, 8); } // valid only when ep[0..7] < 8 (G1)
function spOf(ep) { // valid only when ep[8..11] >= 8 (G1)
  const a = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8];
  return lehmer(a, 4);
}

// ---- move tables (built once at startup by decoding, moving, re-encoding) ----
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const _co2 = new Array(8), _eo2 = new Array(12), _ep2 = new Array(12), _cp2 = new Array(8);
function buildTables() {
  const twM = new Uint16Array(2187 * 18), flM = new Uint16Array(2048 * 18), slM = new Uint16Array(11880 * 18);
  const cpM = new Uint16Array(40320 * 10), epM = new Uint16Array(40320 * 10), spM = new Uint8Array(24 * 10);
  // twist / flip / slice over all 18 moves
  for (let t = 0; t < 2187; t++) {
    let x = t, s = 0;
    for (let i = 0; i < 7; i++) { _co2[i] = x % 3; x = (x / 3) | 0; s += _co2[i]; }
    _co2[7] = (3 - (s % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = _co2.slice(), ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
      applyMoveNum(cp, co, ep, eo, m);
      twM[t * 18 + m] = twistOf(co);
    }
  }
  for (let t = 0; t < 2048; t++) {
    let x = t, s = 0;
    for (let i = 0; i < 11; i++) { _eo2[i] = x % 2; x = (x / 2) | 0; s += _eo2[i]; }
    _eo2[11] = s % 2;
    for (let m = 0; m < 18; m++) {
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = _eo2.slice();
      applyMoveNum(cp, co, ep, eo, m);
      flM[t * 18 + m] = flipOf(eo);
    }
  }
  for (let t = 0; t < 11880; t++) {
    const comb = 494 - ((t / 24) | 0), prm = t % 24;
    // recover slice positions from the combination rank
    let rem = comb; const pos = [];
    for (let k = 4; k >= 1; k--) {
      let p = k - 1;
      while (p + 1 <= 11 && CNK[p + 1][k] <= rem) p++;
      pos.unshift(p); rem -= CNK[p][k];
    }
    const pcs = [0, 1, 2, 3]; unlehmer(prm, 4, pcs);
    for (let i = 0; i < 12; i++) _ep2[i] = -1;
    for (let k = 0; k < 4; k++) _ep2[pos[k]] = pcs[k] + 8;
    for (let m = 0; m < 18; m++) {
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), eo = new Array(12).fill(0);
      const e2 = _ep2.slice();
      applyMoveNum(cp, co, e2, eo, m);
      slM[t * 18 + m] = sliceOf(e2);
    }
  }
  // phase-2 coordinates over the 10 G1 moves
  for (let t = 0; t < 40320; t++) {
    unlehmer(t, 8, _cp2);
    for (let gi = 0; gi < 10; gi++) {
      const cp = _cp2.slice(), co = new Array(8).fill(0), ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
      applyMoveNum(cp, co, ep, eo, G1[gi]);
      cpM[t * 10 + gi] = cpOf(cp);
    }
  }
  for (let t = 0; t < 40320; t++) {
    unlehmer(t, 8, _ep2);
    for (let gi = 0; gi < 10; gi++) {
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), ep = _ep2.slice(), eo = new Array(12).fill(0);
      for (let i = 8; i < 12; i++) ep[i] = i;
      applyMoveNum(cp, co, ep, eo, G1[gi]);
      epM[t * 10 + gi] = epOf(ep);
    }
  }
  for (let t = 0; t < 24; t++) {
    unlehmer(t, 4, _ep2);
    for (let gi = 0; gi < 10; gi++) {
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), ep = [0, 1, 2, 3, 4, 5, 6, 7, 0, 0, 0, 0], eo = new Array(12).fill(0);
      for (let i = 0; i < 4; i++) ep[8 + i] = _ep2[i] + 8;
      applyMoveNum(cp, co, ep, eo, G1[gi]);
      spM[t * 10 + gi] = spOf(ep);
    }
  }
  return { twM, flM, slM, cpM, epM, spM };
}

// ---- pruning tables (BFS from solved over the coordinate move tables) ----
function bfsPrune(size, moves, table, nMoves) {
  const p = new Int8Array(size).fill(-1);
  p[0] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++], d = p[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = table[s * nMoves + m];
      if (p[ns] < 0) { p[ns] = d; q[tail++] = ns; }
    }
  }
  return p;
}

// ---- tables (built once) ----
const T = buildTables();
const TWP = bfsPrune(2187, 18, T.twM, 18);
const FLP = bfsPrune(2048, 18, T.flM, 18);
const SLP = bfsPrune(11880, 18, T.slM, 18);
const CPP = bfsPrune(40320, 10, T.cpM, 10);
// Slice-combination coordinate (phase 1 only): which 4 of the 12 edge
// positions hold the slice edges, 0..494 (solved = 0). G1 needs the slice
// edges IN the slice, in any order — the permutation is a phase-2 coordinate
// (sp). Using the full slice coordinate here forced phase 1 to also sort
// the slice pieces, costing moves. The combination after a move depends only
// on the combination before, so it derives from the full slice table.
const slCM = (() => {
  const t = new Uint16Array(495 * 18);
  for (let c = 0; c < 495; c++)
    for (let m = 0; m < 18; m++) t[c * 18 + m] = (T.slM[(c * 24) * 18 + m] / 24) | 0;
  return t;
})();
const SLCP = bfsPrune(495, 18, slCM, 18);
// Phase-1 combined tables: twist x slice-comb and flip x slice-comb
// (2187*495 and 2048*495). The max of TFP and SLCP alone underestimates the
// phase-1 distance; these capture orientation/slice interaction and prune
// the phase-1 tree far harder.
function bfsPrune1(sizeA, sizeB, tableA, tableB, nMoves) {
  const N = sizeA * sizeB, p = new Int8Array(N).fill(-1);
  p[0] = 0;
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++], d = p[s] + 1;
    const a = (s / sizeB) | 0, b = s % sizeB, ab = a * nMoves, bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = tableA[ab + m] * sizeB + tableB[bb + m];
      if (p[ns] < 0) { p[ns] = d; q[tail++] = ns; }
    }
  }
  return p;
}
const TWSC = bfsPrune1(2187, 495, T.twM, slCM, 18);
const FLSC = bfsPrune1(2048, 495, T.flM, slCM, 18);
const EPP = bfsPrune(40320, 10, T.epM, 10);
const SPP = bfsPrune(24, 10, T.spM, 10);
// Combined phase-2 tables: the single-coordinate maxima (cp 13, ep 8, sp 4)
// underestimate the true phase-2 distance by 4+ moves, so the search chases
// G1 states that look close but are not. Corner-perm x slice-perm and
// UD-edge-perm x slice-perm (40320*24 each) are nearly tight and cheap to BFS.
function bfsPrune2(sizeA, sizeB, tableA, tableB, nMoves) {
  const N = sizeA * sizeB, p = new Int8Array(N).fill(-1);
  p[0] = 0;
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++], d = p[s] + 1;
    const a = (s / sizeB) | 0, b = s % sizeB, ab = a * nMoves, bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = tableA[ab + m] * sizeB + tableB[bb + m];
      if (p[ns] < 0) { p[ns] = d; q[tail++] = ns; }
    }
  }
  return p;
}
const CPSP = bfsPrune2(40320, 24, T.cpM, T.spM, 10);
const EPSP = bfsPrune2(40320, 24, T.epM, T.spM, 10);
// Combined twist x flip pruning table: the three separate phase-1 tables top
// out at 6-7, a weak lower bound on the ~9-12 move phase-1 distance. The
// joint twist+flip distance is nearly tight. Every one of the 18 moves can
// change the pair (a quarter turn twists/flips, a U/D or half turn permutes
// the orientations among positions), so the BFS uses all 18 moves.
// Index = twist*2048 + flip.
const TFP = (() => {
  const N = 2187 * 2048, p = new Int8Array(N).fill(-1);
  p[0] = 0;
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++], d = p[s] + 1;
    const tw = (s / 2048) | 0, fl = s % 2048;
    const tb = tw * 18, fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = T.twM[tb + m] * 2048 + T.flM[fb + m];
      if (p[ns] < 0) { p[ns] = d; q[tail++] = ns; }
    }
  }
  return p;
})();

// Phase-1 lower bound: max of the twist/flip joint table, the slice-comb
// table, and the two orientation/slice combined tables.
function h1Of(tw, fl, slc) {
  let h = TFP[tw * 2048 + fl];
  const s = SLCP[slc]; if (s > h) h = s;
  const a = TWSC[tw * 495 + slc]; if (a > h) h = a;
  const b = FLSC[fl * 495 + slc]; if (b > h) h = b;
  return h;
}

// Phase-2 lower bound: max of the single-coordinate tables and the two
// combined tables (nearly tight).
function h2Of(cp, ep, sp) {
  let h = CPP[cp]; if (EPP[ep] > h) h = EPP[ep]; if (SPP[sp] > h) h = SPP[sp];
  const a = CPSP[cp * 24 + sp]; if (a > h) h = a;
  const b = EPSP[ep * 24 + sp]; if (b > h) h = b;
  return h;
}

// ---- search state (per variant) ----
const P1MAX = 12; // phase-1 distance to G1 is at most 12
const PATH = new Int8Array(64);
let NODES = 0, LIMIT = 0, ABORTED = false;
let MODE = 0, TOTALCAP = 22, BEST = 99, BESTPATH = null, P1D = 0;
let STARTC = null;
let CALLNODES = 0, CALLIMIT = 20000, CALLABORT = false;
// Greedy move-ordering scratch, indexed by search depth so recursion levels
// never clobber each other (phase 1: depth <= 12, 18 moves; phase 2: <= 18, 10).
const _oM = new Int8Array(13 * 18), _oH = new Int8Array(13 * 18);
const _oTw = new Int16Array(13 * 18), _oFl = new Int16Array(13 * 18), _oSl = new Int16Array(13 * 18);
const _o2M = new Int8Array(19 * 10), _o2H = new Int8Array(19 * 10);
const _o2Cp = new Int32Array(19 * 10), _o2Ep = new Int32Array(19 * 10), _o2Sp = new Int8Array(19 * 10);
const _wcp = new Array(8), _wco = new Array(8), _wep = new Array(12), _weo = new Array(12);

function coordsFromPath(depth) {
  for (let i = 0; i < 8; i++) { _wcp[i] = STARTC.cp[i]; _wco[i] = STARTC.co[i]; }
  for (let i = 0; i < 12; i++) { _wep[i] = STARTC.ep[i]; _weo[i] = STARTC.eo[i]; }
  for (let i = 0; i < depth; i++) applyMoveNum(_wcp, _wco, _wep, _weo, PATH[i]);
  return [cpOf(_wcp), epOf(_wep), spOf(_wep)];
}

function dfs2(cp, ep, sp, depth, limit, lastFace) {
  if (ABORTED || CALLABORT) return false;
  if (++NODES > LIMIT) { ABORTED = true; return false; }
  if (++CALLNODES > CALLIMIT) { CALLABORT = true; return false; }
  const h = h2Of(cp, ep, sp);
  if (h === 0) {
    if (P1D + depth < BEST) {
      BEST = P1D + depth;
      BESTPATH = Array.from(PATH.slice(0, P1D + depth));
    }
    return true;
  }
  if (depth === limit || h > limit - depth) return false;
  if (P1D + depth + h >= BEST) return false;
  // Greedy order: try the G1 moves that leave the smallest heuristic first,
  // so the dive heads for the solved state instead of wandering.
  const b = depth * 10;
  let n = 0;
  for (let gi = 0; gi < 10; gi++) {
    const m = G1[gi], f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    const c2 = T.cpM[cp * 10 + gi], e2 = T.epM[ep * 10 + gi], s2 = T.spM[sp * 10 + gi];
    const h2 = h2Of(c2, e2, s2);
    let j = n++;
    while (j > 0 && _o2H[b + j - 1] > h2) {
      _o2M[b + j] = _o2M[b + j - 1]; _o2H[b + j] = _o2H[b + j - 1];
      _o2Cp[b + j] = _o2Cp[b + j - 1]; _o2Ep[b + j] = _o2Ep[b + j - 1]; _o2Sp[b + j] = _o2Sp[b + j - 1];
      j--;
    }
    _o2M[b + j] = m; _o2H[b + j] = h2; _o2Cp[b + j] = c2; _o2Ep[b + j] = e2; _o2Sp[b + j] = s2;
  }
  for (let i = 0; i < n; i++) {
    PATH[P1D + depth] = _o2M[b + i];
    if (dfs2(_o2Cp[b + i], _o2Ep[b + i], _o2Sp[b + i], depth + 1, limit, (_o2M[b + i] / 3) | 0)) {
      if (MODE === 0) return true;
    }
    if (ABORTED || CALLABORT) return false;
  }
  return false;
}

function dfs1(tw, fl, slc, depth, lastFace) {
  if (ABORTED) return false;
  if (++NODES > LIMIT) { ABORTED = true; return false; }
  const h1 = h1Of(tw, fl, slc);
  if (h1 === 0) {
    const [cp, ep, sp] = coordsFromPath(depth);
    // Cheap phase-2 lower bound: only attempt the expensive dfs2 when this
    // G1 state can still reach a solution within the cap; otherwise the
    // call would burn up to CALLIMIT nodes and fail.
    const h2 = h2Of(cp, ep, sp);
    const need = (MODE === 0 ? TOTALCAP : BEST - 1) - depth;
    if (h2 <= need && need >= 0) {
      P1D = depth;
      CALLNODES = 0; CALLABORT = false;
      // Phase 2 (inside G1) has diameter 18; never let the search wander
      // deeper than that chasing a "solution" longer than any useful one.
      dfs2(cp, ep, sp, 0, need > 18 ? 18 : need, -1);
    }
    if (MODE === 0 && BEST <= TOTALCAP) return true;
    if (ABORTED) return false;
  }
  if (depth === P1MAX) return false;
  if (h1 > P1MAX - depth) return false;
  if (MODE === 0) { if (depth + h1 > TOTALCAP) return false; }
  else if (depth + h1 >= BEST) return false;
  // Greedy order: try the moves that leave the smallest phase-1 heuristic
  // first, so the dive heads for G1 instead of wandering lexicographically.
  const b = depth * 18;
  let n = 0;
  for (let f = 0; f < 6; f++) {
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    for (let p = 0; p < 3; p++) {
      const m = f * 3 + p;
      const tw2 = T.twM[tw * 18 + m], fl2 = T.flM[fl * 18 + m], sl2 = slCM[slc * 18 + m];
      const h2 = h1Of(tw2, fl2, sl2);
      let j = n++;
      while (j > 0 && _oH[b + j - 1] > h2) {
        _oM[b + j] = _oM[b + j - 1]; _oH[b + j] = _oH[b + j - 1];
        _oTw[b + j] = _oTw[b + j - 1]; _oFl[b + j] = _oFl[b + j - 1]; _oSl[b + j] = _oSl[b + j - 1];
        j--;
      }
      _oM[b + j] = m; _oH[b + j] = h2; _oTw[b + j] = tw2; _oFl[b + j] = fl2; _oSl[b + j] = sl2;
    }
  }
  for (let i = 0; i < n; i++) {
    PATH[depth] = _oM[b + i];
    if (dfs1(_oTw[b + i], _oFl[b + i], _oSl[b + i], depth + 1, (_oM[b + i] / 3) | 0)) return true;
    if (ABORTED) return false;
  }
  return false;
}

// One axis variant: stage 1 finds any solution <= 22 moves, stage 2 keeps
// searching for shorter ones until the node budget is spent.
function solveVariant(facelets, cap1, cap2) {
  const c = fromFacelets(facelets);
  if (!c) return null;
  STARTC = c;
  const tw0 = twistOf(c.co), fl0 = flipOf(c.eo), slc0 = (sliceOf(c.ep) / 24) | 0;
  NODES = 0; ABORTED = false; BEST = 99; BESTPATH = null;
  MODE = 0; TOTALCAP = 22; LIMIT = cap1;
  dfs1(tw0, fl0, slc0, 0, -1);
  if (cap2 > 0 && NODES < cap1 + cap2) {
    MODE = 1; LIMIT = cap1 + cap2; ABORTED = false;
    dfs1(tw0, fl0, slc0, 0, -1);
  }
  return BESTPATH ? { best: BEST, path: BESTPATH.slice() } : null;
}

// ---- axis transforms (whole-cube frame rotations, via 3D facelet geometry) ----
// For facelet index i (face i/9, position i%9): [normal xyz, position xyz].
function geom(i) {
  const face = (i / 9) | 0, n = i % 9, r = (n / 3) | 0, c = n % 3;
  if (face === 0) return [0, 1, 0, c - 1, 1, r - 1];
  if (face === 1) return [1, 0, 0, 1, 1 - r, 1 - c];
  if (face === 2) return [0, 0, 1, c - 1, 1 - r, 1];
  if (face === 3) return [0, -1, 0, c - 1, -1, 1 - r];
  if (face === 4) return [-1, 0, 0, -1, 1 - r, c - 1];
  return [0, 0, -1, 1 - c, 1 - r, -1];
}
function makeAxis(M, relabel, oldFace) {
  const lut = new Map();
  for (let i = 0; i < 54; i++) lut.set(geom(i).join(','), i);
  const perm = new Array(54);
  for (let j = 0; j < 54; j++) {
    const g = geom(j);
    const o = M(g[0], g[1], g[2]), p = M(g[3], g[4], g[5]);
    perm[j] = lut.get([o[0], o[1], o[2], p[0], p[1], p[2]].join(','));
  }
  return { perm, relabel, oldFace };
}
// Axis FB: new U = old F, new F = old D, new D = old B, new B = old U.
const AXIS_FB = makeAxis((x, y, z) => [x, -z, y], [5, 1, 0, 2, 4, 3], [2, 1, 3, 5, 4, 0]);
// Axis RL: new U = old R, new F = old F, new R = old D, new D = old L.
const AXIS_RL = makeAxis((x, y, z) => [y, -x, z], [4, 0, 2, 1, 3, 5], [1, 3, 2, 4, 0, 5]);
const AXES = [null, AXIS_FB, AXIS_RL];

function transformFacelets(s, ax) {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = FACES[ax.relabel[FACES.indexOf(s[ax.perm[j]])]];
  return out.join('');
}
function mapMoveBack(m, ax) {
  return ax.oldFace[(m / 3) | 0] * 3 + (m % 3);
}

// ---- per-cube driver: node budget split across axes ----
const PER_CUBE_NODES = 25500000;
const STAGE1_CAP = 500000;
const STAGE2_SHARES = [15000000, 6000000, 3000000];
function solveCube(facelets) {
  const results = [];
  for (let a = 0; a < AXES.length; a++) {
    const ax = AXES[a];
    const f2 = ax ? transformFacelets(facelets, ax) : facelets;
    const r = solveVariant(f2, STAGE1_CAP, 0);
    results.push({ ax, r });
  }
  results.sort((x, y) => (x.r ? x.r.best : 99) - (y.r ? y.r.best : 99));
  let best = 99, bestPath = null;
  for (let k = 0; k < results.length; k++) {
    const { ax, r } = results[k];
    let cand = r;
    const cap2 = STAGE2_SHARES[k];
    if (cap2 > 0) {
      const f2 = ax ? transformFacelets(facelets, ax) : facelets;
      const r2 = solveVariant(f2, STAGE1_CAP, cap2);
      if (r2 && (!cand || r2.best < cand.best)) cand = r2;
    }
    if (cand && cand.best < best) {
      best = cand.best;
      bestPath = ax ? cand.path.map((m) => mapMoveBack(m, ax)) : cand.path;
    }
  }
  return bestPath;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- I/O: one run answers every instance in /input ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  let path = solveCube(s);
  if (!path) path = [];
  // Self-check: replay the answer on the scrambled cube; a wrong answer is
  // a bug, so say so on stderr (the file still gets written in format).
  const c = fromFacelets(s);
  for (const m of path) applyMoveNum(c.cp, c.co, c.ep, c.eo, m);
  if (!isSolved(c)) console.error('UNSOLVED ' + id + ' len=' + path.length);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), path.map(moveName).join(' ') + '\n');
}
