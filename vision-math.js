/**
 * vision-math.js
 * Pure ES module port of the vision math, feature extraction, blink detection,
 * calibration, and gaze-zone/cursor regression models from FINAL.py.
 * Zero DOM dependencies, zero external math libraries.
 */

export const W = 1280;
export const H = 720;

export const LEFT_EYE = [362, 385, 387, 263, 373, 380];
export const RIGHT_EYE = [33, 160, 158, 133, 153, 144];
export const IRIS_CANDIDATES = [468, 473];

export const ZONES = [
  "TL-LEFT", "TL-RIGHT", "TR-LEFT", "TR-RIGHT",
  "BL-LEFT", "BL-RIGHT", "BR-LEFT", "BR-RIGHT", "REST",
];
export const COARSE_NAMES = ["TOP-LEFT", "TOP-RIGHT", "BOTTOM-LEFT", "BOTTOM-RIGHT", "REST"];
export const NZ = ZONES.length;
export const FINE_REST = 8;
export const REST = 4;
export const GROUPS = [[0, 1], [2, 3], [4, 5], [6, 7], [8]];

export const EXP_DIM = 12;

export const EMA_ALPHA = 0.64;
export const CLOSE_BELOW = 0.40;
export const REOPEN_P = 0.48;
export const REOPEN_FRAMES = 2;
export const STEADY_P = 0.35;
export const STEADY_AFTER = 0.20;

export const MIN_DELIBERATE = 0.35;
export const MAX_DELIBERATE = 2.80;

export const M = 28;
export const GAP = 14;
export const BOX_W = Math.floor((W - 2 * M - GAP) / 2);
export const BOX_H = 238;
export const MID_H = 156;

export const SLOT_RECTS = [
  [M, M, M + BOX_W, M + BOX_H],
  [M + BOX_W + GAP, M, W - M, M + BOX_H],
  [M, H - M - BOX_H, M + BOX_W, H - M],
  [M + BOX_W + GAP, H - M - BOX_H, W - M, H - M],
];
export const MID_RECT = [M, M + BOX_H + GAP, W - M, M + BOX_H + GAP + MID_H];
const HALF = Math.floor((BOX_W - GAP) / 2);
export const FINE_RECTS = [];
for (const [x0, y0, x1, y1] of SLOT_RECTS) {
  FINE_RECTS.push([x0, y0, x0 + HALF, y1], [x1 - HALF, y0, x1, y1]);
}
export const ZONE_RECTS = [...FINE_RECTS, MID_RECT];

// Full keyboard: 7 x 4 grid under header bar
export const KB_COLS = 7;
export const KB_ROWS = 4;
export const KB_GAP = 11;
export const KB_X0 = M;
export const KB_X1 = W - M;
export const KB_Y0 = 166;
export const KB_Y1 = H - M;
export const KB_CW = Math.floor((KB_X1 - KB_X0 - (KB_COLS - 1) * KB_GAP) / KB_COLS);
export const KB_CH = Math.floor((KB_Y1 - KB_Y0 - (KB_ROWS - 1) * KB_GAP) / KB_ROWS);
export const KEY_RECTS = [];
for (let r = 0; r < KB_ROWS; r++) {
  for (let c = 0; c < KB_COLS; c++) {
    const x0 = KB_X0 + c * (KB_CW + KB_GAP);
    const y0 = KB_Y0 + r * (KB_CH + KB_GAP);
    KEY_RECTS.push([x0, y0, x0 + KB_CW, y0 + KB_CH]);
  }
}
const HB = 108;
const HG = 12;
export const EXIT_RECT = [M, 22, M + HB, 152];
export const SPEAK_RECT = [M + HB + HG, 22, M + 2 * HB + HG, 152];
export const DELW_RECT = [W - M - HB, 22, W - M, 152];
export const DEL_RECT = [W - M - 2 * HB - HG, 22, W - M - HB - HG, 152];
export const TEXT_RECT = [SPEAK_RECT[2] + HG, 22, DEL_RECT[0] - HG, 152];
export const KBD_RECTS = [...KEY_RECTS, EXIT_RECT, SPEAK_RECT, DEL_RECT, DELW_RECT];
export const KBD_N = KBD_RECTS.length;

function centre(r) {
  return [Math.floor((r[0] + r[2]) / 2), Math.floor((r[1] + r[3]) / 2)];
}

function zoneAt(pos) {
  for (let i = 0; i < FINE_RECTS.length; i++) {
    const r = FINE_RECTS[i];
    if (r[0] <= pos[0] && pos[0] <= r[2] && r[1] <= pos[1] && pos[1] <= r[3]) return i;
  }
  const r = MID_RECT;
  return r[0] <= pos[0] && pos[0] <= r[2] && r[1] <= pos[1] && pos[1] <= r[3] ? FINE_REST : null;
}

const _hc = FINE_RECTS.map(centre);
const _my = centre(MID_RECT)[1];
const _by = centre(KEY_RECTS[KEY_RECTS.length - 1])[1];

export const CAL_TARGETS = [
  [Math.floor(W / 2), _my],
  _hc[0], _hc[7], _hc[3], _hc[4],
  [_hc[0][0], _my], [_hc[3][0], _my],
  _hc[1], _hc[6],
  [_hc[1][0] - 180, _by],
  [_hc[6][0] + 40, _by],
  _hc[2], _hc[5],
].map((pos) => ({ pos, zone: zoneAt(pos), key: null }));

export const VAL_TARGETS = [
  ...[7, 8, 1, 6, 0, 3, 5, 2, 4].map((k) => ({
    pos: k < 8 ? _hc[k] : [Math.floor(W / 2), _my],
    zone: k,
    key: null,
  })),
  ...[1, 25, 10, 14, 6, 23, 19].map((k) => ({
    pos: centre(KEY_RECTS[k]),
    zone: null,
    key: k,
  })),
];

// ------------------------------------------------------------ math helpers
function clip(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function norm2(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function meanVec(rows, cols) {
  const mu = new Array(cols).fill(0);
  if (!rows.length) return mu;
  for (const r of rows) {
    for (let j = 0; j < cols; j++) mu[j] += r[j];
  }
  for (let j = 0; j < cols; j++) mu[j] /= rows.length;
  return mu;
}

function stdVec(rows, mu, cols) {
  const sd = new Array(cols).fill(0);
  if (!rows.length) return sd.map(() => 1e-6);
  for (const r of rows) {
    for (let j = 0; j < cols; j++) {
      const d = r[j] - mu[j];
      sd[j] += d * d;
    }
  }
  for (let j = 0; j < cols; j++) sd[j] = Math.sqrt(sd[j] / rows.length) + 1e-6;
  return sd;
}

/**
 * Solve A * X = B using Gaussian elimination with partial pivoting.
 * Supports B as a 2D array (n x m).
 */
export function solveLinear(A, B) {
  const n = A.length;
  const m = B[0].length;
  const M_ = A.map((row, i) => [...row, ...B[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M_[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M_[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivot = r;
      }
    }
    if (pivot !== col) {
      [M_[col], M_[pivot]] = [M_[pivot], M_[col]];
    }
    let diag = M_[col][col];
    if (Math.abs(diag) < 1e-12) {
      diag = diag >= 0 ? 1e-12 : -1e-12;
      M_[col][col] = diag;
    }
    for (let j = col; j < n + m; j++) M_[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M_[r][col];
      for (let j = col; j < n + m; j++) {
        M_[r][j] -= factor * M_[col][j];
      }
    }
  }
  return M_.map((row) => row.slice(n));
}

export function invertMatrix(A) {
  const n = A.length;
  const I = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
  );
  return solveLinear(A, I);
}

// --------------------------------------------------------- eye measurements
export function eyePoints(lm, idx, w, h) {
  return idx.map((i) => [lm[i].x * w, lm[i].y * h]);
}

export function ear(p) {
  const v = norm2(p[1], p[5]) + norm2(p[2], p[4]);
  return v / (2.0 * norm2(p[0], p[3]) + 1e-6);
}

/**
 * Extracts the 6-element feature vector [gx, gy, rv, ear_v, yaw, pitch],
 * average EAR, eye polygons, and average eye width in pixels.
 */
export function extract(lm, w, h) {
  if (!lm || lm.length < 478) {
    throw new Error("Landmarker returned no iris landmarks (need 478).");
  }
  const pl = eyePoints(lm, LEFT_EYE, w, h);
  const pr = eyePoints(lm, RIGHT_EYE, w, h);
  const earV = (ear(pl) + ear(pr)) / 2;
  const irises = IRIS_CANDIDATES.map((i) => [lm[i].x * w, lm[i].y * h]);

  const g = [];
  const widths = [];
  for (const p of [pl, pr]) {
    const cx = (p[0][0] + p[3][0]) / 2;
    const cy = (p[0][1] + p[3][1]) / 2;
    const width = norm2(p[3], p[0]) + 1e-6;
    const ux = (p[3][0] - p[0][0]) / width;
    const uy = (p[3][1] - p[0][1]) / width;
    const vx = -uy;
    const vy = ux;

    let iris = irises[0];
    if (norm2(irises[1], [cx, cy]) < norm2(irises[0], [cx, cy])) {
      iris = irises[1];
    }
    const dx = iris[0] - cx;
    const dy = iris[1] - cy;
    const up = ((p[1][0] - cx) * vx + (p[1][1] - cy) * vy + (p[2][0] - cx) * vx + (p[2][1] - cy) * vy) / 2;
    const lo = ((p[4][0] - cx) * vx + (p[4][1] - cy) * vy + (p[5][0] - cx) * vx + (p[5][1] - cy) * vy) / 2;
    const rv = clip(((dx * vx + dy * vy) - up) / (lo - up + 1e-6), -1.0, 2.0);
    g.push([(dx * ux + dy * uy) / width, (dx * vx + dy * vy) / width, rv]);
    widths.push(width);
  }

  const gx = (g[0][0] + g[1][0]) / 2;
  const gy = (g[0][1] + g[1][1]) / 2;
  const rv = (g[0][2] + g[1][2]) / 2;
  const nose = lm[1];
  const lft = lm[234];
  const rgt = lm[454];
  const top = lm[10];
  const chin = lm[152];
  const fw = Math.abs(rgt.x - lft.x) + 1e-6;
  const fh = Math.abs(chin.y - top.y) + 1e-6;
  const yaw = (nose.x - (lft.x + rgt.x) / 2) / fw;
  const pitch = (nose.y - (top.y + chin.y) / 2) / fh;

  return {
    feat: [gx, gy, rv, earV, yaw, pitch],
    ear: earV,
    points: [pl, pr],
    eyeWidth: (widths[0] + widths[1]) / 2,
  };
}

export class EarBaseline {
  constructor() {
    this.earOpen = 0.28;
    this.earClosed = 0.10;
    this.calibrated = false;
    this.hist = [];
  }

  observe(e) {
    this.hist.push(e);
    if (this.hist.length > 450) this.hist.shift();
    if (!this.calibrated && this.hist.length >= 30) {
      this.earOpen = quantile(this.hist, 0.9);
      this.earClosed = 0.35 * this.earOpen;
    }
  }

  set(openVal, closedVal) {
    if (closedVal > 0.82 * openVal) return false;
    this.earOpen = openVal;
    this.earClosed = closedVal;
    this.calibrated = true;
    return true;
  }

  pOpen(e) {
    if (!this.calibrated && this.hist.length < 30) return 1.0;
    return clip((e - this.earClosed) / (this.earOpen - this.earClosed + 1e-6), 0, 1);
  }
}

export class BlinkDetector {
  constructor() {
    this.p = 1.0;
    this.closed = false;
    this.start = null;
    this.openRun = 0;
    this.reopenT = null;
    this.clean = true;
    this.bump = false;
  }

  reset() {
    this.closed = false;
    this.start = null;
    this.openRun = 0;
  }

  update(pRaw, now) {
    this.p = EMA_ALPHA * pRaw + (1 - EMA_ALPHA) * this.p;
    if (!this.closed) {
      if (this.p < CLOSE_BELOW) {
        this.closed = true;
        this.start = now;
        this.openRun = 0;
        this.reopenT = null;
        this.clean = true;
        this.bump = false;
        return { ev: "close", dur: 0.0 };
      }
      return { ev: "", dur: 0.0 };
    }
    if (now - this.start > STEADY_AFTER) {
      if (pRaw > STEADY_P) {
        this.bump = true;
      } else if (this.bump) {
        this.clean = false;
        this.bump = false;
      }
    }
    if (pRaw > REOPEN_P) {
      if (this.openRun === 0) this.reopenT = now;
      this.openRun += 1;
      if (this.openRun >= REOPEN_FRAMES) {
        const dur = this.reopenT - this.start;
        this.closed = false;
        this.start = null;
        this.openRun = 0;
        return { ev: "open", dur };
      }
    } else {
      this.openRun = 0;
    }
    return { ev: "", dur: 0.0 };
  }
}

// ----------------------------------------------------- gaze zone helpers
export function coarse(p) {
  return GROUPS.map((g) => g.reduce((acc, idx) => acc + (p[idx] || 0), 0));
}

export function coarseConf(conf) {
  const n = GROUPS.length;
  const C = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      let s = 0;
      for (const ia of GROUPS[a]) {
        for (const ib of GROUPS[b]) s += conf[ia][ib];
      }
      C[a][b] = s;
    }
  }
  return C;
}

export function pick(p, prev, thr, stick = 0.12) {
  let best = 0;
  for (let i = 1; i < p.length; i++) {
    if (p[i] > p[best]) best = i;
  }
  if (prev !== null && prev !== best && p[prev] >= Math.max(thr * 0.7, p[best] - stick)) {
    return prev;
  }
  return p[best] >= thr ? best : null;
}

export function kbdDist(cur, r) {
  const dx = Math.max(r[0] - cur[0], 0, cur[0] - r[2]);
  const dy = Math.max(r[1] - cur[1], 0, cur[1] - r[3]);
  return Math.hypot(dx, dy);
}

export function kbdPick(cur, prev = null, margin = 34) {
  if (!cur) return null;
  let best = 0;
  const ds = KBD_RECTS.map((r) => kbdDist(cur, r));
  for (let i = 1; i < ds.length; i++) {
    if (ds[i] < ds[best]) best = i;
  }
  if (ds[best] > margin) return null;
  if (prev !== null && prev !== best && ds[prev] <= margin) {
    const r = KBD_RECTS[best];
    const inset = Math.min(cur[0] - r[0], r[2] - cur[0], cur[1] - r[1], r[3] - cur[1]);
    if (inset < margin) return prev;
  }
  return best;
}

export function outlierMask(X, y, keep = 0.9) {
  const cols = X[0].length;
  const mu = meanVec(X, cols);
  const sd = stdVec(X, mu, cols);
  const ok = new Array(X.length).fill(true);
  const classes = [...new Set(y)];

  for (const k of classes) {
    const idx = [];
    for (let i = 0; i < y.length; i++) if (y[i] === k) idx.push(i);
    if (idx.length < 8) continue;
    const med = new Array(cols).fill(0);
    for (let j = 0; j < cols; j++) {
      med[j] = median(idx.map((i) => X[i][j]));
    }
    const dists = idx.map((i) => {
      let s = 0;
      for (let j = 0; j < cols; j++) {
        const d = (X[i][j] - med[j]) / sd[j];
        s += d * d;
      }
      return Math.sqrt(s);
    });
    const thr = quantile(dists, keep);
    for (let t = 0; t < idx.length; t++) {
      if (dists[t] > thr) ok[idx[t]] = false;
    }
  }
  return ok;
}

function trimOutliers(X, y, keep = 0.9) {
  const ok = outlierMask(X, y, keep);
  const Xo = [];
  const yo = [];
  for (let i = 0; i < X.length; i++) {
    if (ok[i]) {
      Xo.push(X[i]);
      yo.push(y[i]);
    }
  }
  return { X: Xo, y: yo };
}

export class GazeRegressor {
  constructor() {
    this.ready = false;
    this.mu = null;
    this.sd = null;
    this.Wt = null;
  }

  static _f(f) {
    const [gx, gy, rv, e, yaw, pit] = f;
    return [gx, gy, rv, e, yaw, pit, gx * gx, gy * gy, gx * gy];
  }

  fit(X, P, ids, ridge = 0.04) {
    const ok = outlierMask(X, ids);
    const Xf = [];
    const Pf = [];
    for (let i = 0; i < X.length; i++) {
      if (ok[i]) {
        Xf.push(GazeRegressor._f(X[i]));
        Pf.push(P[i]);
      }
    }
    const d = 9;
    this.mu = meanVec(Xf, d);
    this.sd = stdVec(Xf, this.mu, d);
    const n = Xf.length;
    const A = Xf.map((row) => [
      ...row.map((v, j) => (v - this.mu[j]) / this.sd[j]),
      1.0,
    ]);
    const p = d + 1;
    const AtA = Array.from({ length: p }, () => new Array(p).fill(0));
    const AtP = Array.from({ length: p }, () => [0, 0]);
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < p; r++) {
        const ar = A[i][r];
        AtP[r][0] += ar * Pf[i][0];
        AtP[r][1] += ar * Pf[i][1];
        for (let c = 0; c < p; c++) {
          AtA[r][c] += ar * A[i][c];
        }
      }
    }
    for (let r = 0; r < p - 1; r++) AtA[r][r] += ridge * n;
    this.Wt = solveLinear(AtA, AtP);
    this.ready = true;
  }

  predict(f) {
    if (!this.ready) return [W / 2, H / 2];
    const row = GazeRegressor._f(f);
    const z = row.map((v, j) => (v - this.mu[j]) / this.sd[j]);
    z.push(1.0);
    let x = 0;
    let y = 0;
    for (let j = 0; j < z.length; j++) {
      x += z[j] * this.Wt[j][0];
      y += z[j] * this.Wt[j][1];
    }
    return [clip(x, 0, W - 1), clip(y, 0, H - 1)];
  }

  toJSON() {
    return { mu: this.mu, sd: this.sd, Wt: this.Wt };
  }

  load(d) {
    if (!d || !Array.isArray(d.mu) || d.mu.length !== 9 || !Array.isArray(d.Wt) || d.Wt.length !== 10) {
      throw new Error("Unsupported regressor profile");
    }
    this.mu = d.mu.map(Number);
    this.sd = d.sd.map(Number);
    this.Wt = d.Wt.map((r) => [Number(r[0]), Number(r[1])]);
    this.ready = true;
  }
}

export class ZoneClassifier {
  constructor() {
    this.ready = false;
    this.mu = null;
    this.sd = null;
    this.W = null;
    this.b = null;
  }

  static _exp(f) {
    const [gx, gy, rv, e, yaw, pit] = f;
    return [gx, gy, rv, e, yaw, pit, gx * gx, gy * gy, gx * gy, rv * rv, gx * yaw, gy * pit];
  }

  fit(X, y, shrink = 0.12) {
    const trimmed = trimOutliers(X, y);
    const Xe = trimmed.X.map((f) => ZoneClassifier._exp(f));
    const yt = trimmed.y;
    const K = NZ;

    const counts = new Array(K).fill(0);
    for (const k of yt) counts[k] += 1;
    if (counts.some((c) => c < 3)) {
      throw new Error("Every gaze area needs at least 3 calibration samples.");
    }

    const d = EXP_DIM;
    this.mu = meanVec(Xe, d);
    this.sd = stdVec(Xe, this.mu, d);
    const Z = Xe.map((row) => row.map((v, j) => (v - this.mu[j]) / this.sd[j]));

    const means = Array.from({ length: K }, () => new Array(d).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const k = yt[i];
      for (let j = 0; j < d; j++) means[k][j] += Z[i][j];
    }
    for (let k = 0; k < K; k++) {
      for (let j = 0; j < d; j++) means[k][j] /= counts[k];
    }

    const S = Array.from({ length: d }, () => new Array(d).fill(0));
    const denom = Math.max(Z.length - K, 1);
    for (let i = 0; i < Z.length; i++) {
      const m = means[yt[i]];
      for (let r = 0; r < d; r++) {
        const rr = Z[i][r] - m[r];
        for (let c = 0; c < d; c++) S[r][c] += rr * (Z[i][c] - m[c]);
      }
    }
    let trace = 0;
    for (let r = 0; r < d; r++) {
      for (let c = 0; c < d; c++) S[r][c] /= denom;
      trace += S[r][r];
    }
    const iso = trace / d;
    for (let r = 0; r < d; r++) {
      for (let c = 0; c < d; c++) S[r][c] *= 1 - shrink;
      S[r][r] += shrink * iso + 1e-6;
    }

    const Sinv = invertMatrix(S);
    this.W = means.map((m) =>
      Sinv.map((_, c) => m.reduce((acc, mv, r) => acc + mv * Sinv[r][c], 0))
    );
    this.b = means.map((m, k) => {
      const dot = this.W[k].reduce((acc, wv, j) => acc + wv * m[j], 0);
      return -0.5 * dot + Math.log(1 / K);
    });
    this.ready = true;
  }

  proba(f) {
    if (!this.ready) return new Array(NZ).fill(1 / NZ);
    const z = ZoneClassifier._exp(f).map((v, j) => (v - this.mu[j]) / this.sd[j]);
    const s = this.W.map((row, k) => row.reduce((acc, wv, j) => acc + wv * z[j], 0) + this.b[k]);
    const mx = Math.max(...s);
    const e = s.map((v) => Math.exp(v - mx));
    const sum = e.reduce((a, b) => a + b, 0) || 1;
    return e.map((v) => v / sum);
  }

  toJSON() {
    return { mu: this.mu, sd: this.sd, W: this.W, b: this.b };
  }

  load(d) {
    if (!d || !Array.isArray(d.mu) || d.mu.length !== EXP_DIM || !Array.isArray(d.W) || d.W.length !== NZ) {
      throw new Error("Profile from an older version: recalibrate.");
    }
    this.mu = d.mu.map(Number);
    this.sd = d.sd.map(Number);
    this.W = d.W.map((r) => r.map(Number));
    this.b = d.b.map(Number);
    this.ready = true;
  }
}
