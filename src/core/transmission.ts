// Transmittance of glasses / filters / windows (web-only feature).
//
//   T(λ) = (sample − dark) / (100 % − dark)
// measured with the same light source, exposure and geometry. Wavelengths where the 100 % (blank)
// signal is too weak are left undefined (NaN): a lamp with no UV or IR cannot tell anything there.
//
// Derived values (all from T on the 5 nm CIE grid or the 1 nm grid):
// - mean transmittance per band (UV-B, UV-A, HEV blue, B, G, R, near IR) — unweighted means;
// - luminous transmittance τv = Σ D65·V·T / Σ D65·V (380–780 nm) and the ISO 12312-1 filter category;
// - colour of daylight (D65) seen through the lens: xy, CCT, Duv and colour rendering (Ra, R9);
// - sRGB swatches of the CIE test colours seen without / with the lens.

import { CIE_N, CIE_WL_START, CIE_WL_STEP, TCS, XBAR, YBAR, ZBAR } from './cieData'
import { CIE_WL, daylightSpd, lightMetrics, type LightMetrics } from './colorimetry'

export interface Snapshot {
  nmMin: number
  nmMax: number
  values: number[]
  frames?: number // averaged camera frames
  noise?: number[] // spread (standard deviation) of a single frame at every sample
}

export interface TransCurve {
  nmStart: number // first wavelength of the 1 nm grid
  t: number[] // transmittance 0–1 (may exceed 1 slightly from noise), NaN = not measurable
}

const MIN_BLANK = 0.02 // blank signal below 2 % of its maximum → not measurable

function valueAt(s: Snapshot, nm: number): number {
  const n = s.values.length
  const f = ((nm - s.nmMin) * n) / (s.nmMax - s.nmMin)
  if (f < 0 || f > n - 1) return NaN
  const i = Math.floor(f)
  const u = f - i
  return i + 1 < n ? s.values[i] * (1 - u) + s.values[i + 1] * u : s.values[i]
}

// Average over ±0.5 nm (simple box) to get a 1 nm grid that is independent of the sensor sampling
function boxAt(s: Snapshot, nm: number): number {
  let acc = 0
  let cnt = 0
  for (let k = -2; k <= 2; k++) {
    const v = valueAt(s, nm + k * 0.25)
    if (Number.isFinite(v)) {
      acc += v
      cnt++
    }
  }
  return cnt ? acc / cnt : NaN
}

const finiteMean = (v: ArrayLike<number>): number => {
  let acc = 0
  let cnt = 0
  for (let i = 0; i < v.length; i++) {
    if (Number.isFinite(v[i])) {
      acc += v[i]
      cnt++
    }
  }
  return cnt ? acc / cnt : 0
}

// Dark level at a wavelength. Outside the range of the dark snapshot (dark taken at another grating
// position) its mean is used: the dark level belongs to the camera, not to the wavelength.
function darkLevel(dark: Snapshot | null): (nm: number) => number {
  if (!dark) return () => 0
  const mean = finiteMean(dark.values)
  return (nm) => {
    const d = boxAt(dark, nm)
    return Number.isFinite(d) ? d : mean
  }
}

// Where the 100 % signal is strong enough. With the noise of the lamp frames known: where the noise of T,
// with `frames` live frames averaged, stays below MAX_NOISE. The signal is taken over a few nm, so that
// single noisy samples do not switch the curve on and off; narrow lamp lines pass on their own strength.
const MAX_NOISE = 0.1
function measurable(blank: Snapshot, dark: Snapshot | null, frames: number, bMax: number): (nm: number, b: number) => boolean {
  const noise = blank.noise
  if (!noise || noise.length !== blank.values.length) return (_nm, b) => b >= MIN_BLANK * bMax
  const half = (blank.nmMax - blank.nmMin) / 100
  const bAt = boxMeans(blank, half)
  const nAt = boxMeans({ ...blank, values: noise }, half)
  const dAt = dark ? boxMeans(dark, half) : null
  const dMean = dark ? finiteMean(dark.values) : 0
  const k = Math.sqrt(1 / Math.max(1, frames) + 1 / (blank.frames ?? 1) + (dark ? 1 / (dark.frames ?? 1) : 0)) / MAX_NOISE
  return (nm, b) => {
    const d = dAt ? dAt(nm) : 0
    const wide = bAt(nm) - (Number.isFinite(d) ? d : dMean)
    const need = Math.max(MIN_BLANK * bMax, k * nAt(nm))
    return wide >= need || b >= 1.6 * need
  }
}

export function computeTransmission(sample: Snapshot, blank: Snapshot, dark: Snapshot | null): TransCurve | string {
  if (!(blank.nmMax > blank.nmMin)) return 'Err_Uncal'
  const lo = Math.ceil(Math.max(sample.nmMin, blank.nmMin))
  const hi = Math.floor(
    Math.min(
      sample.nmMin + ((sample.nmMax - sample.nmMin) * (sample.values.length - 1)) / sample.values.length,
      blank.nmMin + ((blank.nmMax - blank.nmMin) * (blank.values.length - 1)) / blank.values.length,
    ),
  )
  if (!(hi > lo)) return 'Err_NoOverlap'
  const nms: number[] = []
  const b: number[] = []
  const s: number[] = []
  const darkAt = darkLevel(dark)
  for (let nm = lo; nm <= hi; nm++) {
    const d = darkAt(nm)
    nms.push(nm)
    b.push(boxAt(blank, nm) - d)
    s.push(boxAt(sample, nm) - d)
  }
  const bMax = Math.max(...b.filter(Number.isFinite))
  if (!(bMax > 0)) return 'Err_NoBlank'
  const ok = measurable(blank, dark, sample.frames ?? 1, bMax)
  const t = b.map((bv, i) => (bv > 0 && ok(nms[i], bv) ? Math.max(0, s[i]) / bv : NaN))
  return { nmStart: lo, t }
}

// Mean of a snapshot over nm ± half, from running sums (fast enough for every camera frame)
function boxMeans(s: Snapshot, half: number): (nm: number) => number {
  const n = s.values.length
  const sums = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + s.values[i]
  const perNm = n / (s.nmMax - s.nmMin)
  return (nm) => {
    const f = (nm - s.nmMin) * perNm
    if (f < 0 || f > n - 1) return NaN
    const a = Math.max(0, Math.ceil(f - half * perNm))
    const b = Math.min(n - 1, Math.floor(f + half * perNm))
    return b > a ? (sums[b + 1] - sums[a]) / (b - a + 1) : valueAt(s, nm)
  }
}

// Transmittance at every sample of the measured spectrum, for the main graph (same definition as
// computeTransmission, but on the axis of the sample: a Sol'Ex frame of 20 nm needs more than a 1 nm
// grid). Averaged over ±0.5 nm, less for a narrow spectrum. NaN = not measurable.
export function transmissionOnAxis(sample: Snapshot, blank: Snapshot, dark: Snapshot | null): Float64Array | string {
  if (!(blank.nmMax > blank.nmMin) || !(sample.nmMax > sample.nmMin)) return 'Err_Uncal'
  const n = sample.values.length
  const span = sample.nmMax - sample.nmMin
  const half = Math.min(0.5, span / 400)
  const sAt = boxMeans(sample, half)
  const bAt = boxMeans(blank, half)
  const dAt = dark && dark.nmMax > dark.nmMin ? boxMeans(dark, half) : null
  const dMean = dark ? finiteMean(dark.values) : 0
  const b = new Float64Array(n)
  const out = new Float64Array(n)
  let bMax = -Infinity
  for (let i = 0; i < n; i++) {
    const nm = sample.nmMin + (span * i) / n
    let d = dAt ? dAt(nm) : dMean
    if (!Number.isFinite(d)) d = dMean
    b[i] = bAt(nm) - d
    out[i] = sAt(nm) - d
    if (b[i] > bMax) bMax = b[i]
  }
  if (bMax === -Infinity) return 'Err_NoOverlap'
  if (!(bMax > 0)) return 'Err_NoBlank'
  const ok = measurable(blank, dark, sample.frames ?? 1, bMax)
  for (let i = 0; i < n; i++) out[i] = b[i] > 0 && ok(sample.nmMin + (span * i) / n, b[i]) ? Math.max(0, out[i]) / b[i] : NaN
  return out
}

export function tAt(c: TransCurve, nm: number): number {
  const f = nm - c.nmStart
  if (f < 0 || f > c.t.length - 1) return NaN
  const i = Math.floor(f)
  const u = f - i
  const a = c.t[i]
  const b = c.t[Math.min(i + 1, c.t.length - 1)]
  return Number.isFinite(b) ? a * (1 - u) + b * u : a
}

export interface BandDef {
  key: string
  lo: number
  hi: number
}

export const TRANS_BANDS: BandDef[] = [
  { key: 'UVB', lo: 280, hi: 315 },
  { key: 'UVA', lo: 315, hi: 380 },
  { key: 'HEV', lo: 400, hi: 455 }, // "blue light" band of blue-light filtering lenses
  { key: 'B', lo: 400, hi: 500 },
  { key: 'G', lo: 500, hi: 600 },
  { key: 'R', lo: 600, hi: 700 },
  { key: 'IR', lo: 780, hi: 1000 },
]

export interface BandT {
  key: string
  lo: number
  hi: number
  mean: number | null // mean T over the measurable part of the band (0–1)
  energyBlocked: number | null // 1 − Σ w·T / Σ w: share of the light's energy in the band removed by the sample
  coverage: number // measurable fraction of the band (0–1)
}

// Optional weight w(λ): the spectral power of the light the sample is used with (here: the 100 % lamp
// spectrum, response-corrected when available). Without it the energy share equals 1 − mean T.
export function bandMeans(c: TransCurve, weight?: (nm: number) => number): BandT[] {
  return TRANS_BANDS.map((b) => {
    let acc = 0
    let cnt = 0
    let total = 0
    let wt = 0
    let w = 0
    for (let nm = b.lo; nm <= b.hi; nm++) {
      total++
      const v = tAt(c, nm)
      if (Number.isFinite(v)) {
        acc += v
        cnt++
        const ww = weight ? weight(nm) : 1
        if (Number.isFinite(ww) && ww > 0) {
          wt += ww * Math.min(v, 1)
          w += ww
        }
      }
    }
    return {
      key: b.key,
      lo: b.lo,
      hi: b.hi,
      mean: cnt ? acc / cnt : null,
      energyBlocked: w > 0 ? Math.max(0, 1 - wt / w) : null,
      coverage: total ? cnt / total : 0,
    }
  })
}

// 1 nm weight curve from the 100 % and dark snapshots (optionally multiplied by a response correction)
export function weightCurve(blank: Snapshot, dark: Snapshot | null, response?: (nm: number) => number): TransCurve {
  const lo = Math.ceil(blank.nmMin)
  const hi = Math.floor(blank.nmMin + ((blank.nmMax - blank.nmMin) * (blank.values.length - 1)) / blank.values.length)
  const t: number[] = []
  const darkAt = darkLevel(dark)
  for (let nm = lo; nm <= hi; nm++) {
    const r = response ? response(nm) : 1
    const v = (boxAt(blank, nm) - darkAt(nm)) * r
    t.push(Number.isFinite(v) && v > 0 ? v : NaN)
  }
  return { nmStart: lo, t }
}

// T on the CIE 5 nm grid (NaN where not measurable)
export function tOnCieGrid(c: TransCurve): number[] {
  return CIE_WL.map((w) => tAt(c, w))
}

const D65 = daylightSpd(6504)

export interface Luminous {
  tauV: number | null // 0–1
  category: number | null // ISO 12312-1 filter category 0–4; 5 = below category 4
  coverage: number // V(λ)·D65-weighted fraction of 380–780 nm that is measurable
}

// ISO 12312-1: cat 0 > 80 %, 1: 43–80 %, 2: 18–43 %, 3: 8–18 %, 4: 3–8 %
export function luminousTransmittance(c: TransCurve): Luminous {
  const tg = tOnCieGrid(c)
  let num = 0
  let den = 0
  let all = 0
  for (let i = 0; i < CIE_N; i++) {
    const w = D65[i] * YBAR[i]
    all += w
    if (Number.isFinite(tg[i])) {
      num += w * tg[i]
      den += w
    }
  }
  if (!(den > 0)) return { tauV: null, category: null, coverage: 0 }
  const tauV = num / den
  const p = tauV * 100
  const category = p > 80 ? 0 : p > 43 ? 1 : p > 18 ? 2 : p > 8 ? 3 : p >= 3 ? 4 : 5
  return { tauV, category, coverage: den / all }
}

// Daylight seen through the lens (no chromatic adaptation): colour and colour rendering of D65·T
export function daylightThrough(c: TransCurve): { lens: LightMetrics | null; coverage: number } {
  const tg = tOnCieGrid(c)
  const spd = D65.map((d, i) => (Number.isFinite(tg[i]) ? d * tg[i] : NaN))
  const measured = tg.filter(Number.isFinite).length
  return { lens: lightMetrics(spd), coverage: measured / CIE_N }
}

// XYZ (D65 white Y = 1) → sRGB hex
function xyzToHex(X: number, Y: number, Z: number): string {
  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z
  const g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z
  const b = 0.0557 * X - 0.204 * Y + 1.057 * Z
  const enc = (v: number) => {
    const x = Math.max(0, Math.min(1, v))
    const s = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055
    return Math.round(s * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${enc(r)}${enc(g)}${enc(b)}`
}

export interface Swatch {
  name: string
  without: string // sRGB under D65
  through: string // sRGB of the same colour seen through the lens (unadapted, keeps the lens tint)
}

const SWATCH_NAMES = ['TCS01', 'TCS02', 'TCS03', 'TCS04', 'TCS05', 'TCS06', 'TCS07', 'TCS08', 'TCS09', 'TCS10', 'TCS11', 'TCS12', 'TCS13', 'TCS14']

// White (perfect diffuser) is included first. Missing T values are treated as 1 so that a partly
// measured lens does not produce black swatches; the coverage warning tells the user.
export function swatches(c: TransCurve): Swatch[] {
  const tg = tOnCieGrid(c).map((v) => (Number.isFinite(v) ? v : 1))
  let Yw = 0
  for (let i = 0; i < CIE_N; i++) Yw += D65[i] * YBAR[i]
  const col = (refl: number[] | null, withLens: boolean) => {
    let X = 0
    let Y = 0
    let Z = 0
    for (let i = 0; i < CIE_N; i++) {
      const e = D65[i] * (refl ? refl[i] : 1) * (withLens ? tg[i] : 1)
      X += e * XBAR[i]
      Y += e * YBAR[i]
      Z += e * ZBAR[i]
    }
    return xyzToHex(X / Yw, Y / Yw, Z / Yw)
  }
  const out: Swatch[] = [{ name: 'White', without: col(null, false), through: col(null, true) }]
  TCS.forEach((r, i) => out.push({ name: SWATCH_NAMES[i], without: col(r, false), through: col(r, true) }))
  return out
}

export function curveToCsv(curves: { label: string; curve: TransCurve }[]): string {
  if (curves.length === 0) return ''
  const lo = Math.min(...curves.map((c) => c.curve.nmStart))
  const hi = Math.max(...curves.map((c) => c.curve.nmStart + c.curve.t.length - 1))
  const lines = [['nm', ...curves.map((c) => `${c.label} T%`)].join(';')]
  for (let nm = lo; nm <= hi; nm++) {
    lines.push(
      [nm, ...curves.map((c) => {
        const v = tAt(c.curve, nm)
        return Number.isFinite(v) ? (v * 100).toFixed(2) : ''
      })].join(';'),
    )
  }
  return lines.join('\n') + '\n'
}

export { CIE_WL_START, CIE_WL_STEP }
