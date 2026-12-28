// Automatic scan with a motorized grating (web-only): scan plan, frame timing and the wavelength
// axis of a frame taken at a known centre wavelength.
//
// The turntable reports the wavelength at the frame centre, λc = 2·d·cos(D/2)·sin θ. The rest of the
// frame follows from the grating equation, so the program's own calibration (valid for one grating
// position only) is not used:
//   λ(x) = d · ( sin(θ + D/2) + sin(θ − D/2 + φ) ),  φ = atan(x / f)
import type { Calibration } from './calibration'
import type { MosaicTile } from './mosaic'

export interface ScanGeometry {
  lines: number // grooves per mm
  deviation: number // D, degrees
  focal: number // camera lens, mm
  sensorWidth: number // mm
}

const RAD = Math.PI / 180

// Grating angle θ (radians) for a wavelength at the frame centre; NaN beyond the grating's reach
function thetaOf(g: ScanGeometry, centre: number): number {
  return Math.asin(centre / (2 * (1e6 / g.lines) * Math.cos((g.deviation * RAD) / 2)))
}

// The grating slipped against the motor by a constant angle, found as `offset` nm at the turntable's
// reading `at`. That angle is a different number of nm elsewhere: offset (real − reading) where the
// real centre wavelength is `real`
export function offsetElsewhere(g: ScanGeometry, at: number, offset: number, real: number): number {
  const k = 2 * (1e6 / g.lines) * Math.cos((g.deviation * RAD) / 2)
  return real - k * Math.sin(thetaOf(g, real) - (thetaOf(g, at + offset) - thetaOf(g, at)))
}

// Wavelength at sensor offset x (mm, positive towards longer wavelengths)
function nmAt(g: ScanGeometry, theta: number, x: number): number {
  const h = (g.deviation * RAD) / 2
  return (1e6 / g.lines) * (Math.sin(theta + h) + Math.sin(theta - h + Math.atan(x / g.focal)))
}

// Wavelength range of a frame
export function frameRange(g: ScanGeometry, centre: number): [number, number] {
  const th = thetaOf(g, centre)
  return [nmAt(g, th, -g.sensorWidth / 2), nmAt(g, th, g.sensorWidth / 2)]
}

// Program calibration for a grating position (`n` samples, wavelength rising with the sample number);
// null beyond the grating's reach
export function axisCalibration(g: ScanGeometry, centre: number, n: number, points = 33): Calibration | null {
  const th = thetaOf(g, centre)
  const bins = Array.from({ length: points }, (_, i) => (n * i) / (points - 1))
  const nms = bins.map((b) => nmAt(g, th, ((b + 0.5) / n - 0.5) * g.sensorWidth))
  return nms.every((v, i) => v > 0 && (i === 0 || v > nms[i - 1])) ? { bins, nms } : null
}

// The part of each half frame counted as covered: the outer few percent are cropped / vignetted
const USED = 0.9

// Centre wavelengths of the frames, always upwards: the grating then moves in one direction only and
// its play does not matter
export function planScan(g: ScanGeometry, from: number, to: number, step: number): number[] {
  if (!(step > 0) || !(to > from)) return []
  const lo = (c: number) => c - USED * (c - frameRange(g, c)[0])
  const hi = (c: number) => c + USED * (frameRange(g, c)[1] - c)
  // First frame: its used lower edge at `from`
  let c = from + USED * (from - frameRange(g, from)[0])
  if (!Number.isFinite(c) || !Number.isFinite(lo(c))) return []
  const out = [c]
  while (hi(c) < to) {
    c += step
    if (!Number.isFinite(hi(c))) return [] // beyond the grating's reach
    out.push(c)
    if (out.length > 2000) return []
  }
  return out
}

// Smallest planned overlap of neighbouring frames, as a fraction of the frame (≤ 0: gaps)
export function scanOverlap(g: ScanGeometry, centres: number[], step: number): number {
  let ov = 1
  for (const c of centres) {
    const [a, b] = frameRange(g, c)
    ov = Math.min(ov, 1 - step / (b - a))
  }
  return ov
}

// Columns (as displayed: wavelength rising from left to right) → frame with an equidistant axis
export function scanTile(g: ScanGeometry, cols: ArrayLike<number>, centre: number): MosaicTile {
  const n = cols.length
  const th = thetaOf(g, centre)
  const nms = new Float64Array(n)
  for (let i = 0; i < n; i++) nms[i] = nmAt(g, th, ((i + 0.5) / n - 0.5) * g.sensorWidth)
  const step = (nms[n - 1] - nms[0]) / (n - 1)
  const values = new Float64Array(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    const nm = nms[0] + i * step
    while (k < n - 2 && nms[k + 1] < nm) k++
    const f = Math.min(1, Math.max(0, (nm - nms[k]) / (nms[k + 1] - nms[k])))
    values[i] = cols[k] * (1 - f) + cols[k + 1] * f
  }
  return { id: 0, name: '', nm0: nms[0], step, values, fixed: false, hint: Math.round(centre * 10) / 10, motor: true }
}

// Averages the frames of one grating position. A frame counts only if its exposure began after the
// grating came to rest; when the camera does not tell its exposure time, the first two frames (one
// being exposed, one possibly queued) are dropped instead.
const LATENCY_MS = 150
const DROP_UNKNOWN = 2

// About how many frames DwellCollector will average: `interval` between frames and `exposureMs` in ms.
// The mean over all moments at which the grating may come to rest between two frames
export function expectedFrames(dwellMs: number, interval: number, exposureMs: number | null): number {
  const lost = exposureMs !== null ? exposureMs + LATENCY_MS : DROP_UNKNOWN * interval
  return Math.max(1, Math.round((dwellMs - lost) / interval + 1))
}

export class DwellCollector {
  frames = 0
  clipped = false
  private sum: Float64Array | null = null
  private dropped = 0

  constructor(
    private readyAt: number, // ms, grating at rest
    private dwellMs: number,
  ) {}

  // Returns true when the position is finished
  add(samples: Float64Array, clippedCols: Uint16Array, now: number, exposureMs: number | null): boolean {
    if (now < this.readyAt) return false
    if (exposureMs !== null) {
      if (now - exposureMs - LATENCY_MS < this.readyAt) return false
    } else if (this.dropped < DROP_UNKNOWN) {
      this.dropped++
      return false
    }
    if (!this.sum || this.sum.length !== samples.length) {
      this.sum = new Float64Array(samples.length)
      this.frames = 0
    }
    for (let i = 0; i < samples.length; i++) this.sum[i] += samples[i]
    if (!this.clipped) this.clipped = clippedCols.some((c) => c > 0)
    this.frames++
    return now - this.readyAt >= this.dwellMs
  }

  // Mean spectrum in the program's units (0–65535)
  mean(): Float64Array | null {
    const { sum, frames } = this
    return sum && frames > 0 ? sum.map((v) => (v / frames) * 256) : null
  }
}
