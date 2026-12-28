// Wavelength scale of an automatic scan of a fluorescent lamp from its mercury and argon lines (web-only).
//
// The turntable gives the centre of every frame within a few nm, the lens gives nm per pixel. Both
// carry an error: `c` (offset of a frame, a little different at every stop) and `k` (dispersion, the
// same for the whole scan: the real distance from the lens to the sensor). Known lines recorded in
// several frames, and the 577/579 nm pair inside one frame, give both.
import { tileCentre, tileWidth, type MosaicTile } from './mosaic'

// Air wavelengths; Hg except the last two (Ar)
const LAMP_LINES = [404.656, 435.833, 491.607, 546.074, 576.96, 579.066, 690.752, 696.543, 706.722]
// Recorded together or not at all
const PAIR = [576.96, 579.066]
const PAIR_TOL = 0.035 // nm; neon has pairs only 0.04 nm away from this distance
const GREEN = 546.074

export interface ScanFit {
  k: number // real / assumed dispersion
  tiles: MosaicTile[] // corrected axes; frames with a lamp line are marked fixed
  frames: number // frames with an identified line
  lines: number[] // lines used
  offset: number // mean offset of the frames, nm (scale of the turntable)
  mercury: boolean // certain: 546 nm and the 577/579 nm pair, each in two frames or more
}

interface Peak {
  nm: number
  height: number
}

// Narrow lines clearly above their surroundings (phosphor bands are too wide to count)
function linePeaks(t: MosaicTile): Peak[] {
  const v = t.values
  const n = v.length
  const win = Math.max(10, Math.round(n / 34))
  const maxWidth = n / 50
  const diffs: number[] = []
  for (let i = 1; i < n; i++) diffs.push(Math.abs(v[i] - v[i - 1]))
  diffs.sort((a, b) => a - b)
  const noise = diffs[diffs.length >> 1] || 1
  const out: Peak[] = []
  for (let i = 2; i < n - 2; i++) {
    const a = Math.max(0, i - win)
    const b = Math.min(n - 1, i + win)
    let lo = Infinity
    let top = true
    for (let j = a; j <= b; j++) {
      if (v[j] > v[i] || (v[j] === v[i] && j < i)) {
        top = false
        break
      }
      lo = Math.min(lo, v[j])
    }
    const h = v[i] - lo
    if (!top || h < MIN_SNR * noise) continue
    // Centre of gravity above half height
    let p = i
    let q = i
    while (p > a && v[p - 1] > lo + h / 2) p--
    while (q < b && v[q + 1] > lo + h / 2) q++
    if (q - p + 1 > maxWidth || p === 0 || q === n - 1) continue
    let s = 0
    let sx = 0
    for (let j = p; j <= q; j++) {
      const w = v[j] - lo - h / 2
      s += w
      sx += w * j
    }
    out.push({ nm: t.nm0 + (s > 0 ? sx / s : i) * t.step, height: h })
  }
  // Weak lines next to a strong one are not needed
  const max = Math.max(0, ...out.map((p) => p.height))
  return out.filter((p) => p.height > 0.2 * max)
}

// Mercury pair 576.96 / 579.07 nm in one frame: offset (real − assumed wavelength), or null. Only two
// lines at just this distance and of similar height count, both among the strongest of the frame
export function yellowPairOffset(t: MosaicTile): number | null {
  const peaks = linePeaks(t)
    .sort((a, b) => b.height - a.height)
    .slice(0, 4)
  const dist = PAIR[1] - PAIR[0]
  let best: { c: number; err: number } | null = null
  for (const a of peaks)
    for (const b of peaks) {
      const err = Math.abs(b.nm - a.nm - dist)
      const ratio = a.height / b.height
      if (err > PAIR_TOL || ratio < 0.5 || ratio > 2) continue
      if (!best || err < best.err) best = { c: (PAIR[0] - a.nm + PAIR[1] - b.nm) / 2, err }
    }
  return best?.c ?? null
}

// Any narrow line at all (none: continuous source or dark)
export function hasNarrowLine(t: MosaicTile): boolean {
  return linePeaks(t).length > 0
}

// Mercury green line 546.07 nm: same, when the strongest narrow line of the frame is within `tol` of
// the place expected from an offset already known
export function greenLineOffset(t: MosaicTile, expected: number, tol: number): number | null {
  const peaks = linePeaks(t)
  if (!peaks.length) return null
  const c = GREEN - peaks.reduce((a, b) => (b.height > a.height ? b : a)).nm
  return Math.abs(c - expected) <= tol ? c : null
}

interface Match {
  c: number
  cost: number
  lines: number[]
}

const MIN_SNR = 12
const LINE_TOL = 0.02 // nm, two lines within one frame
const STOP_ERR = 1 // nm, scatter of the stops
const UNEXPLAINED = 9 // cost of a frame whose strongest line fits no lamp line
const SEARCH = 5 // nm

// Best assignment of the strongest line of a frame for a given dispersion and mean offset m
function matchFrame(t: MosaicTile, peaks: Peak[], k: number, m: number): Match | null {
  const cen = tileCentre(t)
  const half = (k * tileWidth(t)) / 2
  const main = peaks.reduce((a, b) => (b.height > a.height ? b : a))
  let best: Match | null = null
  for (const l of LAMP_LINES) {
    const c = l - (cen + k * (main.nm - cen))
    if (Math.abs(c) > SEARCH) continue
    let cost = ((c - m) / STOP_ERR) ** 2
    const res = [c]
    const lines = [l]
    for (const o of LAMP_LINES) {
      if (o === l || Math.abs(o - c - cen) > 0.95 * half) continue
      const r = peaks.map((p) => o - (cen + k * (p.nm - cen))).reduce((a, b) => (Math.abs(b - c) < Math.abs(a - c) ? b : a))
      if (Math.abs(r - c) > 0.5) {
        if (PAIR.includes(o) && PAIR.includes(l)) cost += UNEXPLAINED
      } else {
        cost += ((r - c) / LINE_TOL) ** 2 / 4
        res.push(r)
        lines.push(o)
      }
    }
    if (!best || cost < best.cost) best = { c: res.reduce((a, b) => a + b, 0) / res.length, cost, lines }
  }
  return best && best.cost < UNEXPLAINED ? best : null
}

export function fitScanToLamp(all: MosaicTile[]): ScanFit | null {
  const tiles = all.map((t, i) => ({ t, i, peaks: t.motor ? linePeaks(t) : [] })).filter((x) => x.peaks.length > 0)
  if (tiles.length < 3) return null
  const total = (k: number, m: number) => tiles.reduce((s, x) => s + (matchFrame(x.t, x.peaks, k, m)?.cost ?? UNEXPLAINED), 0)
  let best = { k: 1, m: 0, cost: Infinity }
  const scan = (k0: number, k1: number, dk: number, m0: number, m1: number, dm: number) => {
    for (let k = k0; k <= k1 + 1e-9; k += dk)
      for (let m = m0; m <= m1 + 1e-9; m += dm) {
        const cost = total(k, m)
        if (cost < best.cost) best = { k, m, cost }
      }
  }
  scan(0.85, 1.15, 0.0025, -4, 4, 0.5)
  scan(best.k - 0.003, best.k + 0.003, 0.00025, best.m - 0.5, best.m + 0.5, 0.1)

  const { k, m } = best
  const found = new Map<number, Match>()
  for (const x of tiles) {
    const f = matchFrame(x.t, x.peaks, k, m)
    if (f) found.set(x.i, f)
  }
  const lines = LAMP_LINES.filter((l) => [...found.values()].some((f) => f.lines.includes(l)))
  // One line alone cannot tell the offset from the dispersion
  if (found.size < 3 || lines.length < 2) return null

  // Offset of the other frames: between the nearest frames with a line
  const known = [...found].map(([i, f]) => ({ at: tileCentre(all[i]), c: f.c })).sort((a, b) => a.at - b.at)
  const offset = (at: number): number => {
    const r = known.findIndex((q) => q.at >= at)
    if (r === 0) return known[0].c
    if (r < 0) return known[known.length - 1].c
    const [a, b] = [known[r - 1], known[r]]
    return a.c + ((b.c - a.c) * (at - a.at)) / Math.max(1e-9, b.at - a.at)
  }
  const seen = (...ls: number[]) => [...found.values()].filter((f) => ls.every((l) => f.lines.includes(l))).length
  return {
    k,
    offset: known.reduce((s, q) => s + q.c, 0) / known.length,
    mercury: seen(546.074) >= 2 && seen(...PAIR) >= 2,
    frames: found.size,
    lines,
    tiles: all.map((t, i) => {
      if (!t.motor) return t
      const cen = tileCentre(t)
      const c = found.get(i)?.c ?? offset(cen)
      return { ...t, nm0: cen + c + k * (t.nm0 - cen), step: k * t.step, fixed: found.has(i) }
    }),
  }
}
