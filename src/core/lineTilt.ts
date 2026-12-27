// Tilt of the spectral lines in the camera strip, measured from the 2D image (web-only).
//
// 1. The strip is cut into horizontal bands and every band is averaged into one row profile.
// 2. A coarse search shears the bands against each other and keeps the shear with the sharpest sum,
//    so that strongly tilted lines, smeared in the plain column mean, are found as well.
// 3. In the straightened profile the lines are picked; the centroid of each line is measured in
//    every band and a straight line x(y) is fitted through the centroids.
//
// Sign: positive = the top of the line leans to the right in the picture shown by the program
// (after the horizontal flip). Square pixels are assumed.

export interface StripImage {
  width: number
  height: number
  at: (x: number, y: number) => number // brightness, any linear unit
}

export interface TiltLine {
  x: number // column of the line at half height of the strip
  angle: number // degrees
  sigma: number // 1σ error of the angle, degrees
  shift: number // px, top minus bottom over the whole strip height
  width: number // FWHM of the straightened line, px
  strength: number // height above the background relative to the strongest line, 0..1
}

export interface TiltResult {
  angle: number // weighted mean of the lines, degrees
  sigma: number
  shift: number // px over the strip height
  broadening: number // relative growth of the line width in the column mean caused by the tilt
  lines: TiltLine[] // from left to right
  dark: boolean // absorption lines (dips) were measured
  rows: number
}

export type TiltError = 'low' | 'none' // strip has too few rows / no usable lines

const MAX_ANGLE = 15
const MAX_LINES = 8
const MIN_ROWS = 12
const DEG = 180 / Math.PI

interface Bands {
  profiles: Float64Array[]
  y: number[] // band centres relative to the middle of the strip, px
}

function makeBands(img: StripImage): Bands {
  const { width: w, height: h } = img
  const count = Math.min(24, Math.floor(h / 2))
  const profiles: Float64Array[] = []
  const y: number[] = []
  for (let b = 0; b < count; b++) {
    const y0 = Math.floor((b * h) / count)
    const y1 = Math.floor(((b + 1) * h) / count)
    const p = new Float64Array(w)
    for (let r = y0; r < y1; r++) for (let x = 0; x < w; x++) p[x] += img.at(x, r)
    for (let x = 0; x < w; x++) p[x] /= y1 - y0
    profiles.push(p)
    y.push((y0 + y1 - 1) / 2 - (h - 1) / 2)
  }
  return { profiles, y }
}

// Mean of the bands, each moved back by slope·y (linear interpolation)
function shearedMean(b: Bands, slope: number, out: Float64Array): void {
  const w = out.length
  out.fill(0)
  for (let k = 0; k < b.profiles.length; k++) {
    const p = b.profiles[k]
    const d = slope * b.y[k]
    const i0 = Math.floor(d)
    const f = d - i0
    for (let x = 0; x < w; x++) {
      const i = Math.min(w - 2, Math.max(0, x + i0))
      out[x] += p[i] * (1 - f) + p[i + 1] * f
    }
  }
  for (let x = 0; x < w; x++) out[x] /= b.profiles.length
}

// Energy of the slope of the profile over 2 px: largest when the lines of all bands coincide
function sharpness(p: Float64Array): number {
  let s = 0
  for (let x = 2; x < p.length; x++) s += (p[x] - p[x - 2]) ** 2
  return s
}

function coarseSlope(b: Bands, rows: number): number {
  const buf = new Float64Array(b.profiles[0].length)
  const score = (slope: number) => {
    shearedMean(b, slope, buf)
    return sharpness(buf)
  }
  const max = Math.tan(MAX_ANGLE / DEG)
  // One step moves the ends of the strip by 1 px against the middle
  const steps = Math.min(100, Math.ceil((max * rows) / 2))
  let best = 0
  let bestScore = score(0)
  for (let i = -steps; i <= steps; i++) {
    const s = score((i * max) / steps)
    if (s > bestScore * 1.0001) {
      bestScore = s
      best = (i * max) / steps
    }
  }
  return best
}

function median(v: number[]): number {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function noiseOf(p: Float64Array): number {
  const d: number[] = []
  const step = Math.max(1, Math.floor(p.length / 1500))
  for (let x = 1; x < p.length - 1; x += step) d.push(Math.abs(p[x - 1] - 2 * p[x] + p[x + 1]))
  return (median(d) * 1.4826) / Math.sqrt(6)
}

interface Peak {
  x: number
  height: number
  width: number
}

// Narrow peaks standing out of the local background
function findLines(p: Float64Array): Peak[] {
  const w = p.length
  const maxWidth = Math.max(12, w / 60)
  const reach = Math.ceil(maxWidth * 2)
  const noise = noiseOf(p)
  const found: Peak[] = []
  for (let i = 3; i < w - 3; i++) {
    const v = p[i]
    if (!(v >= p[i + 1] && v > p[i - 1] && v >= p[i + 2] && v > p[i - 2] && v >= p[i + 3] && v > p[i - 3])) continue
    let lMin = v
    for (let j = i - 1; j >= Math.max(0, i - reach) && p[j] <= v; j--) lMin = Math.min(lMin, p[j])
    let rMin = v
    for (let j = i + 1; j <= Math.min(w - 1, i + reach) && p[j] <= v; j++) rMin = Math.min(rMin, p[j])
    const base = Math.max(lMin, rMin)
    const height = v - base
    if (height <= 6 * noise || height <= 0) continue
    const half = base + height / 2
    let l = i
    while (l > 0 && p[l] > half) l--
    let r = i
    while (r < w - 1 && p[r] > half) r++
    if (p[l] > half || p[r] > half) continue
    const xl = l + (half - p[l]) / (p[l + 1] - p[l])
    const xr = r - (half - p[r]) / (p[r - 1] - p[r])
    if (xr - xl > maxWidth) continue
    found.push({ x: (xl + xr) / 2, height, width: xr - xl })
  }
  const top = Math.max(0, ...found.map((f) => f.height))
  return found
    .filter((f) => f.height > 0.04 * top)
    .sort((a, b) => b.height - a.height)
    .slice(0, MAX_LINES)
}

// Centroid of the line around x0 (part above 30 % of the height), null when it does not stand out
function centroid(p: Float64Array, x0: number, half: number, noise: number): number | null {
  let c = x0
  for (let pass = 0; pass < 4; pass++) {
    const a = Math.round(c - half)
    const b = Math.round(c + half)
    if (a < 0 || b > p.length - 1) return null
    // Background: straight line through the mean of the two outer pixels on each side
    const bl = (p[a] + p[a + 1]) / 2
    const br = (p[b] + p[b - 1]) / 2
    const at = (x: number) => p[x] - (bl + ((br - bl) * (x - a - 0.5)) / (b - a - 1))
    let top = 0
    for (let x = a; x <= b; x++) top = Math.max(top, at(x))
    if (top <= 5 * noise || top <= 0) return null
    let s = 0
    let sx = 0
    for (let x = a; x <= b; x++) {
      const v = at(x) - 0.3 * top
      if (v > 0) {
        s += v
        sx += v * x
      }
    }
    const next = sx / s
    const moved = Math.abs(next - c)
    c = next
    if (moved < 0.02) break
  }
  return Math.abs(c - x0) > half ? null : c
}

function fitLine(pts: { x: number; y: number }[]): { a: number; b: number; sb: number; rms: number } {
  const n = pts.length
  const my = pts.reduce((s, p) => s + p.y, 0) / n
  const mx = pts.reduce((s, p) => s + p.x, 0) / n
  let syy = 0
  let sxy = 0
  for (const p of pts) {
    syy += (p.y - my) ** 2
    sxy += (p.y - my) * (p.x - mx)
  }
  const b = sxy / syy
  const a = mx - b * my
  let ss = 0
  for (const p of pts) ss += (p.x - a - b * p.y) ** 2
  const rms = Math.sqrt(ss / Math.max(1, n - 2))
  return { a, b, sb: rms / Math.sqrt(syy), rms }
}

function measure(bands: Bands, rows: number): TiltLine[] {
  const w = bands.profiles[0].length
  const slope = coarseSlope(bands, rows)
  const mean = new Float64Array(w)
  shearedMean(bands, slope, mean)
  const peaks = findLines(mean)
  const noises = bands.profiles.map(noiseOf)
  const top = Math.max(0, ...peaks.map((p) => p.height))
  const out: TiltLine[] = []
  for (const pk of peaks) {
    // Window: wide enough for the line and the error of the coarse slope, but short of the neighbours
    let half = Math.max(5, pk.width * 1.6 + 2)
    for (const o of peaks) if (o !== pk) half = Math.min(half, Math.abs(o.x - pk.x) / 2)
    if (half < Math.max(3, pk.width * 0.9)) continue
    let pts: { x: number; y: number }[] = []
    bands.profiles.forEach((p, k) => {
      const c = centroid(p, pk.x + slope * bands.y[k], half, noises[k])
      if (c !== null) pts.push({ x: c, y: bands.y[k] })
    })
    const enough = () => {
      if (pts.length < Math.max(5, bands.y.length / 3)) return false
      return pts[pts.length - 1].y - pts[0].y >= rows * 0.4
    }
    if (!enough()) continue
    // Drop bands spoiled by dust or a hot pixel
    const f0 = fitLine(pts)
    const res = pts.map((p) => Math.abs(p.x - f0.a - f0.b * p.y))
    const lim = Math.max(0.1, 4 * 1.4826 * median(res))
    pts = pts.filter((_, i) => res[i] <= lim)
    if (!enough()) continue
    const f = fitLine(pts)
    if (f.rms > Math.max(1, pk.width / 2)) continue
    out.push({
      x: f.a,
      angle: -Math.atan(f.b) * DEG,
      sigma: (f.sb / (1 + f.b * f.b)) * DEG,
      shift: -f.b * (rows - 1),
      width: pk.width,
      strength: pk.height / top,
    })
  }
  return out
}

export function measureTilt(img: StripImage): TiltResult | TiltError {
  const rows = img.height
  if (rows < MIN_ROWS || img.width < 32) return 'low'
  const bands = makeBands(img)
  let lines = measure(bands, rows)
  let dark = false
  if (!lines.length) {
    // Absorption lines on a continuum (e.g. the Sun)
    for (const p of bands.profiles) for (let x = 0; x < p.length; x++) p[x] = -p[x]
    lines = measure(bands, rows)
    dark = true
  }
  // A line far off the others is a false match
  if (lines.length >= 3) {
    const m = median(lines.map((l) => l.angle))
    lines = lines.filter((l) => Math.abs(l.angle - m) <= Math.max(0.5, 5 * l.sigma))
  }
  if (!lines.length) return 'none'
  let sw = 0
  let sa = 0
  for (const l of lines) {
    const wt = 1 / (l.sigma ** 2 + 0.02 ** 2)
    sw += wt
    sa += wt * l.angle
  }
  const angle = sa / sw
  const shift = Math.tan(angle / DEG) * (rows - 1)
  // The tilt smears the line over |shift| px in the column mean: variances add
  const width = median(lines.map((l) => l.width))
  const broadening = Math.sqrt(1 + (8 * Math.LN2 * shift * shift) / 12 / (width * width)) - 1
  lines.sort((a, b) => a.x - b.x)
  return { angle, sigma: Math.sqrt(1 / sw), shift, broadening, lines, dark, rows }
}
