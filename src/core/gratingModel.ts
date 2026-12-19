// Grating model of a spectrograph with a rotating grating (web-only feature), e.g. Sol'Ex.
//
// With the slit, collimator and camera fixed and the grating turned about one axis, the
// wavelength at any pixel depends only on the grating angle and the pixel position:
//
//   m·λ = d · ( sin α + sin β )
//   α = θ + D/2                       (incidence, D = angle between the collimator and camera arms)
//   β = θ − D/2 + φ(x)                (diffraction towards the pixel)
//   φ(x) = atan( s·x·cos τ / (f + s·x·sin τ) )
//   θ = k · (dial − zero)             (grating angle from the scale ring, k = ±1)
//
// d = 10⁶ / (lines per mm) nm, x = pixel offset from the frame centre in mm, f = camera lens focal
// length, τ = detector tilt, s = ±1 (which way wavelength runs along the sensor). At θ = 0 the
// camera sees the zero order, so `zero` is the dial reading of the zero order.
//
// Calibration points (dial angle, sensor position, known wavelength, order) from a few sources at
// different dial angles fit zero and f (and optionally D and τ, Levenberg–Marquardt). The model then
// gives the wavelength axis for any dial angle, also where no reference line is available.
// An offset of the optical axis from the frame centre is exactly equivalent to a change of zero
// and D, so it is not a separate parameter.

import type { Calibration } from './calibration'

export interface GratingSetup {
  lines: number // grooves per mm
  deviation: number // D, degrees (Sol'Ex ≈ 34°)
  focal: number // f, mm, start value of the fit (Sol'Ex camera lens 125 mm)
  pixel: number // µm per sample of the spectrum (sensor pixel × binning × camera downscaling)
  samples: number // spectrum samples across the sensor (camera width) the pixel size refers to
  fitDeviation: boolean
  fitTilt: boolean
}

export const DEFAULT_SETUP: GratingSetup = {
  lines: 2400,
  deviation: 34,
  focal: 125,
  pixel: 2.4,
  samples: 3096,
  fitDeviation: false,
  fitTilt: false,
}

export interface GratingPoint {
  id: number
  dial: number // scale ring reading, degrees
  u: number // position on the sensor 0…1, as read out by the camera (before Flip H)
  nm: number // known wavelength in air (0 = zero order)
  order: number // diffraction order of the line (1, 2, …)
  label: string
  use: boolean
}

export interface GratingParams {
  zero: number // dial reading of the zero order (θ = 0), degrees
  dir: 1 | -1 // k
  sx: 1 | -1 // s
  focal: number // mm
  deviation: number // degrees
  tilt: number // degrees
}

export interface GratingFit {
  params: GratingParams
  rms: number // nm
  residuals: number[] // per point (same order as the points given, unused ones too), model − known, nm
  sigma: { zero: number; focal: number; deviation: number; tilt: number } // 1σ, NaN when not fitted / not determinable
  used: number
  fitted: ('zero' | 'focal' | 'deviation' | 'tilt')[]
}

const RAD = Math.PI / 180
// The tilt only bends the axis slightly (frames are narrow): keep a poorly determined fit in a sane range
const MAX_TILT = 20

function pixelMm(setup: GratingSetup, u: number): number {
  return (u - 0.5) * setup.samples * setup.pixel * 1e-3
}

// Wavelength (nm) of order m at sensor position u for a dial reading
export function modelNm(setup: GratingSetup, p: GratingParams, dial: number, u: number, order = 1): number {
  const d = 1e6 / setup.lines
  const th = p.dir * (dial - p.zero) * RAD
  const half = (p.deviation * RAD) / 2
  const x = p.sx * pixelMm(setup, u)
  const ct = Math.cos(p.tilt * RAD)
  const st = Math.sin(p.tilt * RAD)
  const phi = Math.atan2(x * ct, p.focal + x * st)
  return (d / order) * (Math.sin(th + half) + Math.sin(th - half + phi))
}

// Grating angle θ (radians) that puts order m of λ at sensor position u
function thetaFor(setup: GratingSetup, deviation: number, focal: number, sx: number, nm: number, u: number, order: number): number {
  const d = 1e6 / setup.lines
  const half = (deviation * RAD) / 2
  const phi = Math.atan2(sx * pixelMm(setup, u), focal)
  // sin(θ+h) + sin(θ−h+φ) = P sin θ + Q cos θ
  const P = Math.cos(half) + Math.cos(phi - half)
  const Q = Math.sin(half) + Math.sin(phi - half)
  const R = Math.hypot(P, Q)
  const c = (order * nm) / d / R
  if (Math.abs(c) > 1) return NaN
  return Math.asin(c) - Math.atan2(Q, P)
}

// Dial reading that brings λ to the centre of the frame (null when λ is beyond the grating's reach)
export function dialFor(setup: GratingSetup, p: GratingParams, nm: number, order = 1): number | null {
  const th = thetaFor(setup, p.deviation, p.focal, p.sx, nm, 0.5, order)
  if (!Number.isFinite(th)) return null
  return p.zero + (p.dir * th) / RAD
}

// Dial reading at which the model puts order m of λ exactly at sensor position u (as read out,
// before Flip H). Used to pin the model to one known line in the frame: the dial reading is the
// least accurate input, the line position is exact. null when λ is out of reach
export function dialForAt(setup: GratingSetup, p: GratingParams, nm: number, u: number, order = 1): number | null {
  const th = thetaFor(setup, p.deviation, p.focal, p.sx, nm, u, order)
  if (!Number.isFinite(th)) return null
  let dial = p.zero + (p.dir * th) / RAD
  // thetaFor ignores the detector tilt: polish with a few Newton steps on the full model
  for (let i = 0; i < 4; i++) {
    const f0 = modelNm(setup, p, dial, u, order) - nm
    const slope = (modelNm(setup, p, dial + 0.001, u, order) - modelNm(setup, p, dial - 0.001, u, order)) / 0.002
    if (!Number.isFinite(f0) || !Number.isFinite(slope) || slope === 0) return null
    dial -= f0 / slope
    if (Math.abs(f0) < 1e-6) break
  }
  return Number.isFinite(dial) ? dial : null
}

// Wavelength at the frame centre and at both edges for a dial reading
export function coverage(setup: GratingSetup, p: GratingParams, dial: number): { centre: number; lo: number; hi: number; perDeg: number } {
  const a = modelNm(setup, p, dial, 0)
  const b = modelNm(setup, p, dial, 1)
  const centre = modelNm(setup, p, dial, 0.5)
  const perDeg = Math.abs(modelNm(setup, p, dial + 0.05, 0.5) - modelNm(setup, p, dial - 0.05, 0.5)) / 0.1
  return { centre, lo: Math.min(a, b), hi: Math.max(a, b), perDeg }
}

// Sensor position (as read out, before Flip H) of an output sample index
export function binToU(bin: number, numSamples: number, flipH: boolean): number {
  const u = (bin + 0.5) / numSamples
  return flipH ? 1 - u : u
}

// Calibration (bins → nm) for a dial reading. `reversed`: wavelength falls along the displayed
// axis, which the program's calibration cannot hold — toggle Flip H
export function calibrationFor(
  setup: GratingSetup,
  p: GratingParams,
  dial: number,
  numSamples: number,
  flipH: boolean,
  points = 33,
): { calibration: Calibration; reversed: boolean } {
  const bins: number[] = []
  const nms: number[] = []
  for (let i = 0; i < points; i++) {
    const bin = (numSamples * i) / (points - 1)
    bins.push(bin)
    nms.push(modelNm(setup, p, dial, binToU(bin, numSamples, flipH)))
  }
  let increasing = true
  for (let i = 1; i < nms.length; i++) if (!(nms[i] > nms[i - 1])) increasing = false
  return { calibration: { bins, nms }, reversed: !increasing }
}

// ---------------------------------------------------------------------------------------------
// Fit

type Key = 'zero' | 'focal' | 'deviation' | 'tilt'

function residualsOf(setup: GratingSetup, p: GratingParams, pts: GratingPoint[]): number[] {
  return pts.map((q) => modelNm(setup, p, q.dial, q.u, q.order) - q.nm)
}

function withVals(p: GratingParams, keys: Key[], v: number[]): GratingParams {
  const o = { ...p }
  keys.forEach((k, i) => {
    o[k] = v[i]
  })
  return o
}

// Solve A·x = b (small dense system, Gaussian elimination with partial pivoting)
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((r, i) => [...r, b[i]])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r
    if (Math.abs(M[piv][c]) < 1e-300) return null
    ;[M[c], M[piv]] = [M[piv], M[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / M[c][c]
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((r, i) => r[n] / r[i])
}

function invert(A: number[][]): number[][] | null {
  const n = A.length
  const cols: number[][] = []
  for (let j = 0; j < n; j++) {
    const e = new Array(n).fill(0)
    e[j] = 1
    const x = solve(A, e)
    if (!x) return null
    cols.push(x)
  }
  return A.map((_, i) => cols.map((c) => c[i]))
}

const STEP: Record<Key, number> = { zero: 1e-4, focal: 1e-3, deviation: 1e-4, tilt: 1e-3 }

function jacobian(setup: GratingSetup, p: GratingParams, keys: Key[], pts: GratingPoint[], r0: number[]): number[][] {
  const J = pts.map(() => new Array(keys.length).fill(0))
  keys.forEach((k, j) => {
    const h = STEP[k]
    const r1 = residualsOf(setup, { ...p, [k]: p[k] + h }, pts)
    for (let i = 0; i < pts.length; i++) J[i][j] = (r1[i] - r0[i]) / h
  })
  return J
}

function sse(r: number[]): number {
  let s = 0
  for (const v of r) s += v * v
  return Number.isFinite(s) ? s : Infinity
}

// Levenberg–Marquardt on the chosen parameters
function lm(setup: GratingSetup, start: GratingParams, keys: Key[], pts: GratingPoint[]): { p: GratingParams; cost: number } {
  let p = start
  let r = residualsOf(setup, p, pts)
  let cost = sse(r)
  let lambda = 1e-3
  for (let it = 0; it < 200 && Number.isFinite(cost); it++) {
    const J = jacobian(setup, p, keys, pts, r)
    const n = keys.length
    const A = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)))
    const g = Array.from({ length: n }, (_, a) => J.reduce((s, row, i) => s + row[a] * r[i], 0))
    let improved = false
    for (let tries = 0; tries < 12; tries++) {
      const Ad = A.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lambda) + 1e-12 : v)))
      const dx = solve(
        Ad,
        g.map((v) => -v),
      )
      if (!dx) break
      const cand = withVals(
        p,
        keys,
        keys.map((k, i) => p[k] + dx[i]),
      )
      if (cand.focal <= 1 || Math.abs(cand.tilt) > MAX_TILT || cand.deviation <= 0 || cand.deviation >= 170) {
        lambda *= 10
        continue
      }
      const rc = residualsOf(setup, cand, pts)
      const c = sse(rc)
      if (c < cost) {
        const rel = (cost - c) / Math.max(cost, 1e-30)
        p = cand
        r = rc
        cost = c
        lambda = Math.max(lambda / 10, 1e-9)
        improved = true
        if (rel < 1e-12) return { p, cost }
        break
      }
      lambda *= 10
    }
    if (!improved) break
  }
  return { p, cost }
}

export type FitError = 'few' | 'positions' | 'failed'

// Fit the model to the used points. Needs ≥ 2 points at different sensor positions or angles;
// D needs points at ≥ 2 dial angles and ≥ 4 points, the tilt ≥ 4 points
export function fitGrating(setup: GratingSetup, all: GratingPoint[]): GratingFit | FitError {
  const pts = all.filter((q) => q.use && Number.isFinite(q.dial) && Number.isFinite(q.u) && Number.isFinite(q.nm) && q.order >= 1)
  if (pts.length < 2) return 'few'
  // Points that all sit at the same position and angle carry no information about the dispersion
  const q0 = pts[0]
  if (pts.every((q) => Math.abs(q.u - q0.u) < 2e-3 && Math.abs(q.dial - q0.dial) < 0.01)) return 'positions'
  const angles = new Set(pts.map((q) => Math.round(q.dial * 100)))
  const keys: Key[] = ['zero', 'focal']
  if (setup.fitDeviation && angles.size >= 2 && pts.length >= 4) keys.push('deviation')
  if (setup.fitTilt && pts.length >= 4) keys.push('tilt')

  let best: { p: GratingParams; cost: number } | null = null
  for (const dir of [1, -1] as const) {
    for (const sx of [1, -1] as const) {
      for (const fMul of [1, 0.6, 1.6]) {
        const f0 = setup.focal * fMul
        // Start: zero from every point with the start D and f, median
        const zs = pts
          .map((q) => {
            const th = thetaFor(setup, setup.deviation, f0, sx, q.nm, q.u, q.order)
            return q.dial - (dir * th) / RAD
          })
          .filter(Number.isFinite)
          .sort((a, b) => a - b)
        if (!zs.length) continue
        const start: GratingParams = { zero: zs[Math.floor(zs.length / 2)], dir, sx, focal: f0, deviation: setup.deviation, tilt: 0 }
        const r = lm(setup, start, keys, pts)
        if (!best || r.cost < best.cost) best = r
      }
    }
  }
  if (!best || !Number.isFinite(best.cost)) return 'failed'

  const p = best.p
  const r = residualsOf(setup, p, pts)
  const dof = pts.length - keys.length
  const s2 = dof > 0 ? best.cost / dof : NaN
  const sigma = { zero: NaN, focal: NaN, deviation: NaN, tilt: NaN }
  if (dof > 0) {
    const J = jacobian(setup, p, keys, pts, r)
    const n = keys.length
    const A = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => J.reduce((s, row) => s + row[a] * row[b], 0)))
    const inv = invert(A)
    if (inv) keys.forEach((k, i) => (sigma[k] = Math.sqrt(Math.max(0, inv[i][i] * s2))))
  }
  return {
    params: p,
    rms: Math.sqrt(best.cost / pts.length),
    residuals: all.map((q) => modelNm(setup, p, q.dial, q.u, q.order) - q.nm),
    sigma,
    used: pts.length,
    fitted: keys,
  }
}
