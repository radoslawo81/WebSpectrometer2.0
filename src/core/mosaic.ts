// Spectrum mosaic (web-only): stitch frames taken at successive grating angles into one wide,
// high-resolution spectrum.
//
// Every frame (tile) keeps the wavelength axis it had when it was captured. A tile marked "fixed"
// keeps that axis as it is (e.g. calibrated on lamp lines at that grating position). All other
// tiles are registered automatically on the part they share with the mosaic built so far: a shift
// (and, when the overlap holds at least two lines, a dispersion scale) is found by normalized
// cross-correlation of the high-passed spectra, so lines and absorption dips drive the match and
// a different continuum level does not. The intensity of each tile is matched in the overlap and
// the tiles are blended with weights that fall to zero towards the frame edges (vignetting).

export interface MosaicTile {
  id: number
  name: string
  nm0: number // wavelength of sample 0 as captured
  step: number // nm per sample as captured (> 0)
  values: Float64Array
  fixed: boolean // keep the captured calibration, do not register
  hint: number | null // approximate centre wavelength (e.g. read from the grating scale ring)
  motor?: boolean // axis computed from the motorized grating's position: good to a few nm, never guessed
}

export type MosaicDirection = 1 | -1 | 0 // next frame towards longer (1) / shorter (-1) wavelengths, 0 = either

export interface MosaicOptions {
  direction: MosaicDirection
  overlap: number // planned overlap between consecutive frames, 0.1–0.9
  fitScale: 'auto' | 'on' | 'off'
  matchGain: boolean
  edgeCrop: number // fraction of every tile dropped at each edge, 0–0.2
  includeUncertain: boolean // also blend frames with an uncertain match (risk of doubled lines)
}

export const DEFAULT_MOSAIC_OPTIONS: MosaicOptions = {
  direction: 1,
  overlap: 0.5,
  fitScale: 'auto',
  matchGain: true,
  edgeCrop: 0.02,
  includeUncertain: false,
}

// 'motor': no reliable match, placed by the position of the motorized grating
export type PlaceStatus = 'anchor' | 'fixed' | 'motor' | 'ok' | 'weak' | 'failed'

export interface Placement {
  shift: number // nm added after scaling about the tile centre
  scale: number // dispersion factor relative to the captured axis
  gain: number
  score: number // normalized cross-correlation in the overlap (−1…1)
  overlap: number // fraction of the tile that overlaps the mosaic built before it
  features: number // lines / dips found in the overlap
  ambiguity: number // second-best / best correlation (close to 1 = several positions fit)
  scaleFitted: boolean
  status: PlaceStatus
  // Blended into the mosaic. A frame that could not be placed reliably is left out: put at a guessed
  // position it would add its lines a second time, shifted
  included: boolean
}

export interface MosaicResult {
  placements: Placement[] // per tile, same order as the tiles
  nms: number[]
  values: number[]
  gapNm: number // total width of wavelength ranges no tile covers
}

const MIN_OVERLAP = 0.08
// Dispersion changes very little between neighbouring grating positions: allow ±1 % per frame
// (a wider range lets noise or a wrong line pair pull the scale away, and the error then carries on)
const MAX_SCALE_DEV = 0.01
const MIN_SCALE_NCC = 0.8
const MAX_GRID = 400000
// Motorized grating: repeatability of a stop (nm) and error of the travelled distance (flexing frame)
const MOTOR_STOP_TOL = 1.5 // nm, scatter of the stops around the fitted scale
const MOTOR_TOL = 2
const MOTOR_TRAVEL_ERR = 0.12
// Weight of “no travel error” in its fit: (stop error 0.7 nm / typical travel error 6 %)²
const MOTOR_RATE_PRIOR = 136

export function tileLength(t: MosaicTile): number {
  return t.values.length
}
export function tileCentre(t: MosaicTile): number {
  return t.nm0 + (t.step * (t.values.length - 1)) / 2
}
export function tileWidth(t: MosaicTile): number {
  return t.step * (t.values.length - 1)
}

function mapNm(t: MosaicTile, p: { shift: number; scale: number }, k: number): number {
  const c = tileCentre(t)
  return c + p.scale * (t.nm0 + k * t.step - c) + p.shift
}

// Wavelength range a placed tile covers (after edge crop)
export function placedRange(t: MosaicTile, p: Placement, edgeCrop: number): [number, number] {
  const n = t.values.length
  const c = Math.floor(n * edgeCrop)
  const a = mapNm(t, p, c)
  const b = mapNm(t, p, n - 1 - c)
  return a < b ? [a, b] : [b, a]
}

// Signal minus its running mean over 2h+1 samples: keeps lines and dips, removes the continuum
function highPass(v: ArrayLike<number>, h: number): Float64Array {
  const n = v.length
  const pre = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + (Number.isFinite(v[i]) ? v[i] : 0)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - h)
    const b = Math.min(n, i + h + 1)
    out[i] = v[i] - (pre[b] - pre[a]) / (b - a)
  }
  return out
}

function hpHalfWindow(n: number): number {
  return Math.max(6, Math.round(n / 50))
}

interface Grid {
  g0: number
  gs: number
  raw: Float64Array
  w: Float64Array
  hp: Float64Array
}

// Blend weight inside a tile: 0 at the (cropped) edges, rising as a raised cosine to 1 over 15 % of the tile
function edgeWeight(k: number, c: number, n: number): number {
  const taper = Math.max(1, 0.15 * n)
  const d = Math.min(k - c, n - 1 - c - k) / taper
  if (d <= 0) return 1e-3
  if (d >= 1) return 1
  return Math.max(1e-3, 0.5 - 0.5 * Math.cos(Math.PI * d))
}

function buildGrid(tiles: MosaicTile[], pl: (Placement | null)[], opts: MosaicOptions): Grid | null {
  let lo = Infinity
  let hi = -Infinity
  let gs = Infinity
  for (let i = 0; i < tiles.length; i++) {
    const p = pl[i]
    if (!p || !p.included) continue
    const [a, b] = placedRange(tiles[i], p, opts.edgeCrop)
    lo = Math.min(lo, a)
    hi = Math.max(hi, b)
    gs = Math.min(gs, Math.abs(tiles[i].step * p.scale))
  }
  if (!Number.isFinite(lo) || !(gs > 0)) return null
  let len = Math.floor((hi - lo) / gs) + 1
  if (len > MAX_GRID) {
    gs = (hi - lo) / (MAX_GRID - 1)
    len = MAX_GRID
  }
  const sum = new Float64Array(len)
  const w = new Float64Array(len)
  for (let i = 0; i < tiles.length; i++) {
    const p = pl[i]
    if (!p || !p.included) continue
    const t = tiles[i]
    const n = t.values.length
    const c = Math.floor(n * opts.edgeCrop)
    const cen = tileCentre(t)
    const [a, b] = placedRange(t, p, opts.edgeCrop)
    const j0 = Math.max(0, Math.ceil((a - lo) / gs))
    const j1 = Math.min(len - 1, Math.floor((b - lo) / gs))
    for (let j = j0; j <= j1; j++) {
      const nm = lo + j * gs
      const kf = ((nm - p.shift - cen) / p.scale + cen - t.nm0) / t.step
      if (kf < c || kf > n - 1 - c) continue
      const k0 = Math.min(n - 2, Math.floor(kf))
      const f = kf - k0
      const v = t.values[k0] * (1 - f) + t.values[k0 + 1] * f
      const wt = edgeWeight(kf, c, n)
      sum[j] += wt * p.gain * v
      w[j] += wt
    }
  }
  const raw = new Float64Array(len)
  for (let j = 0; j < len; j++) raw[j] = w[j] > 0 ? sum[j] / w[j] : 0
  // High-pass window in grid samples matches the one used on the tiles
  let h = 6
  for (let i = 0; i < tiles.length; i++) {
    const p = pl[i]
    if (p && p.included) h = Math.max(h, Math.round((hpHalfWindow(tiles[i].values.length) * tiles[i].step) / gs))
  }
  return { g0: lo, gs, raw, w, hp: highPass(raw, h) }
}

interface Score {
  ncc: number
  pairs: number
  frac: number
}

// Normalized cross-correlation of the tile (high-passed) against the grid where the grid has data
function scoreAt(t: MosaicTile, thp: Float64Array, shift: number, scale: number, D: number, g: Grid, crop: number): Score {
  const n = t.values.length
  const c = Math.floor(n * crop)
  const cen = tileCentre(t)
  let sx = 0
  let sy = 0
  let sxx = 0
  let syy = 0
  let sxy = 0
  let m = 0
  let tot = 0
  const len = g.raw.length
  for (let k = c; k <= n - 1 - c; k += D) {
    tot++
    const nm = cen + scale * (t.nm0 + k * t.step - cen) + shift
    const gi = (nm - g.g0) / g.gs
    const i0 = Math.floor(gi)
    if (i0 < 0 || i0 + 1 >= len) continue
    if (g.w[i0] <= 0 || g.w[i0 + 1] <= 0) continue
    const f = gi - i0
    const y = g.hp[i0] * (1 - f) + g.hp[i0 + 1] * f
    const x = thp[k]
    sx += x
    sy += y
    sxx += x * x
    syy += y * y
    sxy += x * y
    m++
  }
  if (m < 3) return { ncc: -1, pairs: m, frac: tot ? m / tot : 0 }
  const vx = sxx - (sx * sx) / m
  const vy = syy - (sy * sy) / m
  const cov = sxy - (sx * sy) / m
  const ncc = vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : -1
  return { ncc, pairs: m, frac: tot ? m / tot : 0 }
}

// Number of lines / dips of the grid in the wavelength range [a, b]
function countFeatures(g: Grid, a: number, b: number, hpHalf: number): number {
  const i0 = Math.max(0, Math.ceil((a - g.g0) / g.gs))
  const i1 = Math.min(g.hp.length - 1, Math.floor((b - g.g0) / g.gs))
  if (i1 - i0 < 5) return 0
  const vals: number[] = []
  for (let i = i0; i <= i1; i++) if (g.w[i] > 0) vals.push(Math.abs(g.hp[i]))
  if (vals.length < 5) return 0
  vals.sort((x, y) => x - y)
  const noise = Math.max(1e-9, vals[Math.floor(vals.length / 2)] * 1.4826)
  // Max |hp| as the scale for the threshold so a strong line does not count its own wings
  const peak = vals[vals.length - 1]
  const thr = Math.max(6 * noise, 0.08 * peak)
  const sep = Math.max(2, Math.round(hpHalf / 2))
  let count = 0
  let last = -Infinity
  for (let i = i0 + 1; i < i1; i++) {
    const v = Math.abs(g.hp[i])
    if (g.w[i] <= 0 || v < thr) continue
    if (v < Math.abs(g.hp[i - 1]) || v < Math.abs(g.hp[i + 1])) continue
    if (i - last < sep) continue
    count++
    last = i
  }
  return count
}

function parabolaOffset(a: number, b: number, c: number): number {
  const den = a - 2 * b + c
  if (!(Math.abs(den) > 1e-12)) return 0
  const d = (0.5 * (a - c)) / den
  return Math.max(-1, Math.min(1, d))
}

interface Prior {
  shift: number // expected shift (used if the match fails)
  lo: number // search range of shift (nm)
  hi: number
  scale: number // starting scale
}

interface RegisterOut {
  shift: number
  scale: number
  score: number
  frac: number
  ambiguity: number
  features: number
  scaleFitted: boolean
  found: boolean
}

function register(t: MosaicTile, g: Grid, prior: Prior, opts: MosaicOptions, quick: boolean): RegisterOut {
  const n = t.values.length
  const h = hpHalfWindow(n)
  const thp = highPass(t.values, h)
  const D = Math.max(1, Math.floor(n / (quick ? 400 : 700)))
  const minPairs = Math.max(12, Math.floor((MIN_OVERLAP * n) / D))
  const sstep = t.step * D
  const steps = Math.max(1, Math.ceil((prior.hi - prior.lo) / sstep))
  const scores = new Float64Array(steps + 1).fill(-2)
  let best = -1
  for (let s = 0; s <= steps; s++) {
    const sc = scoreAt(t, thp, prior.lo + s * sstep, prior.scale, D, g, opts.edgeCrop)
    if (sc.pairs < minPairs) continue
    scores[s] = sc.ncc
    if (best < 0 || sc.ncc > scores[best]) best = s
  }
  const fail: RegisterOut = {
    shift: prior.shift,
    scale: prior.scale,
    score: 0,
    frac: 0,
    ambiguity: 1,
    features: 0,
    scaleFitted: false,
    found: false,
  }
  if (best < 0) return fail
  // Ambiguity: best correlation away from the winning peak (beyond one high-pass window)
  const excl = Math.max(2, Math.ceil(h / D))
  let second = -1
  for (let s = 0; s <= steps; s++) {
    if (Math.abs(s - best) <= excl) continue
    // only local maxima count as competing positions
    const v = scores[s]
    if (v <= -2) continue
    if ((s > 0 && scores[s - 1] > v) || (s < steps && scores[s + 1] > v)) continue
    if (v > second) second = v
  }
  let shift = prior.lo + best * sstep
  const bestNcc = scores[best]
  const ambiguity = bestNcc > 0 ? Math.max(0, second) / bestNcc : 1

  // Fine shift at full resolution around the coarse peak
  const fineAt = (sc: number, centre: number, range: number): { shift: number; ncc: number; frac: number } => {
    const m = Math.max(1, Math.ceil(range / t.step))
    let bs = centre
    let bv = -2
    let bf = 0
    let bi = 0
    const vals: number[] = []
    for (let i = -m; i <= m; i++) {
      const r = scoreAt(t, thp, centre + i * t.step, sc, 1, g, opts.edgeCrop)
      const v = r.pairs >= minPairs * D ? r.ncc : -2
      vals.push(v)
      if (v > bv) {
        bv = v
        bs = centre + i * t.step
        bf = r.frac
        bi = i + m
      }
    }
    if (bi > 0 && bi < vals.length - 1 && vals[bi - 1] > -2 && vals[bi + 1] > -2) {
      bs += parabolaOffset(vals[bi - 1], vals[bi], vals[bi + 1]) * t.step
    }
    return { shift: bs, ncc: bv, frac: bf }
  }

  let scale = prior.scale
  let r = quick ? { shift, ncc: bestNcc, frac: 0 } : fineAt(scale, shift, sstep * 1.5)
  if (quick) r.frac = scoreAt(t, thp, shift, scale, D, g, opts.edgeCrop).frac
  shift = r.shift

  const [a, b] = (() => {
    const x0 = mapNm(t, { shift, scale }, Math.floor(n * opts.edgeCrop))
    const x1 = mapNm(t, { shift, scale }, n - 1 - Math.floor(n * opts.edgeCrop))
    return x0 < x1 ? [x0, x1] : [x1, x0]
  })()
  const features = countFeatures(g, a, b, Math.round((h * t.step) / g.gs))

  // Dispersion: needs at least two features spread over a reasonable overlap
  let scaleFitted = false
  const wantScale = !quick && (opts.fitScale === 'on' || (opts.fitScale === 'auto' && features >= 2 && r.frac >= 0.15))
  if (wantScale && r.ncc > 0.3) {
    const NS = 24
    const svals: number[] = []
    const sshift: number[] = []
    let bi = -1
    for (let i = 0; i <= NS; i++) {
      const sc = prior.scale * (1 - MAX_SCALE_DEV + (2 * MAX_SCALE_DEV * i) / NS)
      // Scaling about the tile centre moves the overlap edge: widen the shift search accordingly
      const range = MAX_SCALE_DEV * Math.abs(tileWidth(t)) * 0.6 + 2 * t.step
      const f = fineAt(sc, shift, range)
      svals.push(f.ncc)
      sshift.push(f.shift)
      if (bi < 0 || f.ncc > svals[bi]) bi = i
    }
    const coarseStep = (2 * MAX_SCALE_DEV * prior.scale) / NS
    let bestSc = prior.scale * (1 - MAX_SCALE_DEV) + bi * coarseStep
    let bestV = svals[bi]
    let bestSh = sshift[bi]
    // Finer pass around the coarse optimum: sharp lines make the correlation peak narrow in scale
    const NF = 12
    const fv: number[] = []
    const fsc: number[] = []
    const fsh: number[] = []
    for (let i = 0; i <= NF; i++) {
      const sc = bestSc + ((i - NF / 2) * 2 * coarseStep) / NF
      const f = fineAt(sc, bestSh, 3 * t.step + Math.abs(sc - bestSc) * Math.abs(tileWidth(t)) * 0.6)
      fv.push(f.ncc)
      fsc.push(sc)
      fsh.push(f.shift)
    }
    let fi = 0
    for (let i = 1; i <= NF; i++) if (fv[i] > fv[fi]) fi = i
    if (fv[fi] >= bestV) {
      bestV = fv[fi]
      bestSc = fsc[fi]
      bestSh = fsh[fi]
      if (fi > 0 && fi < NF) bestSc += parabolaOffset(fv[fi - 1], fv[fi], fv[fi + 1]) * ((2 * coarseStep) / NF)
    }
    if (bestV > r.ncc + 1e-4 && bestV >= MIN_SCALE_NCC) {
      const f = fineAt(bestSc, bestSh, 2 * t.step)
      scale = bestSc
      shift = f.shift
      r = f
      scaleFitted = true
    }
  }
  return { shift, scale, score: r.ncc, frac: r.frac, ambiguity, features, scaleFitted, found: true }
}

function sameAxis(a: MosaicTile, b: MosaicTile): boolean {
  const w = Math.abs(tileWidth(a))
  return Math.abs(tileCentre(a) - tileCentre(b)) < 0.02 * w && Math.abs(a.step - b.step) < 0.01 * Math.abs(a.step)
}

// Search range for a tile: approximate centre given, same axis as the previous frame (calibration
// not changed while turning the grating), or its own (re)calibrated axis
// learned: signed centre-to-centre step of the last reliably placed pair (the real turn of the
// grating), frames: how many frames back the previous placed frame is
function priorFor(
  t: MosaicTile,
  prev: MosaicTile | null,
  prevP: Placement | null,
  opts: MosaicOptions,
  learned: number | null = null,
  frames = 1,
): Prior {
  const w = Math.abs(tileWidth(t))
  const cen = tileCentre(t)
  if (t.hint !== null && Number.isFinite(t.hint)) {
    const s = t.hint - cen
    return { shift: s, lo: s - 0.3 * w, hi: s + 0.3 * w, scale: 1 }
  }
  if (prev && prevP && sameAxis(t, prev)) {
    const pc = tileCentre(prev) + prevP.shift
    const base0 = pc - cen
    if (learned !== null) {
      // The grating is turned by about the same amount each time: search around the measured step
      const e = learned * frames
      const far0 = w * (1 - MIN_OVERLAP)
      const lo = Math.max(-far0, e - Math.max(0.3 * w, 0.5 * Math.abs(e)))
      const hi = Math.min(far0, e + Math.max(0.3 * w, 0.5 * Math.abs(e)))
      if (hi > lo) return { shift: base0 + e, lo: base0 + lo, hi: base0 + hi, scale: prevP.scale }
    }
    // Search only overlaps within ±0.25 of the planned one: with few lines a far-away position can
    // match a different pair of lines just as well
    const ovHi = Math.min(0.97, opts.overlap + 0.25)
    const ovLo = Math.max(MIN_OVERLAP, opts.overlap - 0.25)
    const near = w * (1 - ovHi)
    const far = w * (1 - ovLo)
    const exp = pc + (opts.direction === -1 ? -1 : 1) * w * (1 - opts.overlap) - cen
    const base = pc - cen
    if (opts.direction === 1) return { shift: exp, lo: base + near, hi: base + far, scale: prevP.scale }
    if (opts.direction === -1) return { shift: exp, lo: base - far, hi: base - near, scale: prevP.scale }
    return { shift: exp, lo: base - far, hi: base + far, scale: prevP.scale }
  }
  return { shift: 0, lo: -0.15 * w, hi: 0.15 * w, scale: 1 }
}

// Motorized grating: the position is known, only its error is searched. `matched`: frames placed on
// lines. The error is predicted from the nearest of them and from the travel error (nm per nm)
// seen so far; the search widens with the distance from it
function motorPrior(tiles: MosaicTile[], pl: (Placement | null)[], matched: number[], i: number): Prior {
  const w = Math.abs(tileWidth(tiles[i]))
  const cen = tileCentre(tiles[i])
  const near = matched.reduce((a, b) => (Math.abs(tileCentre(tiles[b]) - cen) <= Math.abs(tileCentre(tiles[a]) - cen) ? b : a))
  const at = matched.map((j) => tileCentre(tiles[j]))
  const sh = matched.map((j) => (pl[j] as Placement).shift)
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  const ma = mean(at)
  const ms = mean(sh)
  let sxy = 0
  let sxx = MOTOR_RATE_PRIOR
  at.forEach((x, k) => {
    sxy += (x - ma) * (sh[k] - ms)
    sxx += (x - ma) ** 2
  })
  const distance = cen - tileCentre(tiles[near])
  const p = pl[near] as Placement
  const shift = p.shift + (sxy / sxx) * distance
  // Fitted to lamp lines: the scale is known, only the stops of the motor still scatter
  const fitted = matched.some((j) => tiles[j].fixed)
  const tol = fitted ? MOTOR_STOP_TOL : Math.min(0.3 * w, MOTOR_TOL + MOTOR_TRAVEL_ERR * Math.abs(distance))
  return { shift, lo: shift - tol, hi: shift + tol, scale: p.scale }
}

function gainFor(t: MosaicTile, p: Placement, g: Grid, crop: number): number | null {
  const n = t.values.length
  const c = Math.floor(n * crop)
  const cen = tileCentre(t)
  let srt = 0
  let stt = 0
  let m = 0
  for (let k = c; k <= n - 1 - c; k++) {
    const nm = cen + p.scale * (t.nm0 + k * t.step - cen) + p.shift
    const gi = (nm - g.g0) / g.gs
    const i0 = Math.floor(gi)
    if (i0 < 0 || i0 + 1 >= g.raw.length || g.w[i0] <= 0 || g.w[i0 + 1] <= 0) continue
    const f = gi - i0
    const r = g.raw[i0] * (1 - f) + g.raw[i0 + 1] * f
    const v = t.values[k]
    srt += r * v
    stt += v * v
    m++
  }
  if (m < 10 || !(stt > 0)) return null
  const gain = srt / stt
  return gain > 0.05 && gain < 20 ? gain : null
}

function statusOf(r: RegisterOut): PlaceStatus {
  if (!r.found) return 'failed'
  if (r.score >= 0.7 && r.features >= 1 && r.ambiguity < 0.8) return 'ok'
  if (r.score >= 0.4) return 'weak'
  return 'failed'
}

export function assembleMosaic(tiles: MosaicTile[], opts: MosaicOptions): MosaicResult | null {
  if (tiles.length === 0) return null
  const pl: (Placement | null)[] = tiles.map(() => null)
  const unit = (status: PlaceStatus): Placement => ({
    shift: 0,
    scale: 1,
    gain: 1,
    score: 1,
    overlap: 0,
    features: 0,
    ambiguity: 0,
    scaleFitted: false,
    status,
    included: true,
  })
  const anyFixed = tiles.some((t) => t.fixed)
  if (anyFixed) {
    // Fixed tiles keep their own axis; intensities matched one after another
    let first = true
    for (let i = 0; i < tiles.length; i++) {
      if (!tiles[i].fixed) continue
      const p = unit('fixed')
      if (!first && opts.matchGain) {
        const g = buildGrid(tiles, pl, opts)
        const gain = g ? gainFor(tiles[i], p, g, opts.edgeCrop) : null
        if (gain !== null) p.gain = gain
      }
      pl[i] = p
      first = false
    }
  } else {
    pl[0] = unit('anchor')
  }
  let learned: number | null = null
  const matched = pl.flatMap((p, i) => (p ? [i] : [])) // motorized scan: frames whose position is certain
  for (let i = 0; i < tiles.length; i++) {
    if (pl[i]) continue
    const t = tiles[i]
    const g = buildGrid(tiles, pl, opts)
    // Previous frame that is part of the mosaic (skipped frames do not count as a reference)
    let j = i - 1
    while (j >= 0 && !(pl[j] && (pl[j] as Placement).included)) j--
    const prev = j >= 0 ? tiles[j] : null
    const prevP = j >= 0 ? pl[j] : null
    const motor = !!(t.motor && tiles[matched[0]].motor)
    const prior = motor ? motorPrior(tiles, pl, matched, i) : priorFor(t, prev, prevP, opts, learned, i - j)
    if (!g) {
      pl[i] = { ...unit('failed'), shift: prior.shift, scale: prior.scale, score: 0, included: false }
      continue
    }
    // Motorized frames all have the dispersion of the grating equation: fitted frame by frame on a few
    // lines it would only drift
    const r = register(t, g, prior, motor ? { ...opts, fitScale: 'off' } : opts, false)
    const found = statusOf(r)
    const status: PlaceStatus = motor && found !== 'ok' ? 'motor' : found
    if (motor && status === 'ok') matched.push(i)
    const p: Placement = {
      shift: r.shift,
      scale: r.scale,
      gain: 1,
      score: r.score,
      overlap: r.frac,
      features: r.features,
      ambiguity: r.ambiguity,
      scaleFitted: r.scaleFitted,
      status,
      included: status === 'ok' || status === 'motor' || (status === 'weak' && opts.includeUncertain),
    }
    if (p.status === 'failed' || p.status === 'motor') {
      p.shift = prior.shift
      p.scale = prior.scale
    }
    if (opts.matchGain) {
      // Gains chain from frame to frame, so a wrong one would scale everything after it: trust the
      // overlap only when the frame is placed reliably, and keep it within ×0.5–2 of the previous frame
      const pg = prevP ? prevP.gain : 1
      const gain = p.status === 'ok' || (p.status === 'weak' && p.score >= 0.6) ? gainFor(t, p, g, opts.edgeCrop) : null
      p.gain = gain !== null ? Math.min(2 * pg, Math.max(0.5 * pg, gain)) : pg
    }
    if (p.status === 'ok' && prev && prevP && sameAxis(t, prev)) {
      learned = (tileCentre(t) + p.shift - (tileCentre(prev) + prevP.shift)) / (i - j)
    }
    pl[i] = p
  }
  const placements = pl as Placement[]
  const g = buildGrid(tiles, placements, opts)
  if (!g) return null
  const nms: number[] = new Array(g.raw.length)
  const values: number[] = new Array(g.raw.length)
  let gap = 0
  for (let j = 0; j < g.raw.length; j++) {
    nms[j] = g.g0 + j * g.gs
    values[j] = g.raw[j]
    if (g.w[j] <= 0) gap += g.gs
  }
  // A single empty sample where two frames just touch is rounding, not a gap
  return { placements, nms, values, gapNm: gap > 1.5 * g.gs ? gap : 0 }
}

// Live check while turning the grating: where the current spectrum falls against the tiles taken
// so far (quick, decimated). Returns null when it cannot be placed.
export interface LiveProbe {
  overlap: number
  score: number
  centre: number
  status: PlaceStatus
}

export function probeLive(tiles: MosaicTile[], res: MosaicResult, live: MosaicTile, opts: MosaicOptions): LiveProbe | null {
  if (tiles.length === 0) return null
  // Compare with the last frame that is part of the mosaic
  let last = tiles.length - 1
  while (last >= 0 && !res.placements[last].included) last--
  if (last < 0) return null
  const g = buildGrid(tiles, res.placements, opts)
  if (!g) return null
  const prior = priorFor({ ...live, hint: null }, tiles[last], res.placements[last], opts)
  const r = register(live, g, prior, opts, true)
  if (!r.found) return { overlap: 0, score: 0, centre: tileCentre(live) + prior.shift, status: 'failed' }
  // Overlap with the last tile only: that is what the planned overlap refers to
  const lp = res.placements[last]
  const [a0, a1] = placedRange(tiles[last], lp, opts.edgeCrop)
  const lpL: Placement = { ...lp, shift: r.shift, scale: r.scale }
  const [b0, b1] = placedRange(live, lpL, opts.edgeCrop)
  const ov = Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)) / Math.max(1e-9, b1 - b0)
  return { overlap: ov, score: r.score, centre: tileCentre(live) + r.shift, status: statusOf(r) }
}

// Planner: frames needed to cover [from, to] with frames of a given width and overlap
export function framesNeeded(width: number, overlap: number, from: number, to: number): number {
  const span = Math.abs(to - from)
  const stepNm = width * (1 - overlap)
  if (!(width > 0) || !(stepNm > 0)) return 0
  if (span <= width) return 1
  return Math.ceil((span - width) / stepNm) + 1
}
