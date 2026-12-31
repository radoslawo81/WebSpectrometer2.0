// State for the Transmission window (web-only): dark and 100 % (lamp without filter) spectra and saved
// transmittance curves. All are kept in localStorage; the 100 % spectrum is only valid for the same
// lamp, exposure and geometry, so its time is shown and a changed set-up is reported.
import { useSyncExternalStore } from 'react'
import { computeTransmission, transmissionOnAxis, weightCurve, type Snapshot, type TransCurve } from '../core/transmission'
import { BLOCKS, blockMeans, changeLimits, RollingAverage } from '../core/rollingAverage'
import { responseAt } from '../core/responseCal'
import { getLightResponse } from './lightStore'
import { pipeline, subscribeFrame } from './engine'
import { getState, setSettings } from './store'

const SAVED_KEY = 'webspectrometer.transmissionCurves'
const BLANK_KEY = 'webspectrometer.transBlank'
const DARK_KEY = 'webspectrometer.transDark'
// The 100 % and dark spectra are the mean of as many frames as the live curve (setting TransAverage),
// but at least COLLECT_FRAMES and COLLECT_MS: their noise stays in every curve measured with them
const COLLECT_MS = 2000
const COLLECT_FRAMES = 5
export const CURVE_COLORS = ['#d62728', '#1f77b4', '#2ca02c', '#9467bd', '#ff7f0e', '#8c564b']
const MAX_SAVED = 6

export interface SavedCurve {
  id: number
  label: string
  color: string
  visible: boolean
  curve: TransCurve
  weight?: TransCurve // lamp spectrum (response-corrected if available) used for energy shares
  time: number
}

export interface StoredSnapshot extends Snapshot {
  time: number
  frames: number // averaged camera frames (1 = spectrum from a file)
  background: boolean // the Background filter was on
  blockStd?: number[] // spread of the block means from frame to frame (core/rollingAverage)
}

interface TransState {
  dark: StoredSnapshot | null
  blank: StoredSnapshot | null
  collecting: { kind: 'dark' | 'blank'; frames: number; target: number } | null
  saved: SavedCurve[]
}

function loadSnapshot(key: string): StoredSnapshot | null {
  try {
    const s = JSON.parse(localStorage.getItem(key) ?? 'null') as StoredSnapshot | null
    return s && Array.isArray(s.values) && s.values.length > 1 ? s : null
  } catch {
    return null
  }
}

function persistSnapshot(key: string, s: StoredSnapshot | null) {
  try {
    if (s) localStorage.setItem(key, JSON.stringify({ ...s, values: s.values.map((v) => Math.round(v * 10) / 10), noise: s.noise?.map((v) => Math.round(v * 10) / 10) }))
    else localStorage.removeItem(key)
  } catch {
    // Storage full or blocked: valid until the page is closed. Do not leave an older one behind.
    try {
      localStorage.removeItem(key)
    } catch {
      // ignore
    }
  }
}

function loadSaved(): SavedCurve[] {
  try {
    const raw = localStorage.getItem(SAVED_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as SavedCurve[]
    // JSON stores NaN as null
    const fix = (c?: TransCurve) => (c ? { ...c, t: c.t.map((v) => (v == null ? NaN : v)) } : undefined)
    return arr.map((c) => ({ ...c, curve: fix(c.curve)!, weight: fix(c.weight) }))
  } catch {
    return []
  }
}

function persist(saved: SavedCurve[]) {
  try {
    localStorage.setItem(
      SAVED_KEY,
      JSON.stringify(
        saved.map((c) => ({
          ...c,
          curve: { ...c.curve, t: c.curve.t.map((v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null)) },
          weight: c.weight ? { ...c.weight, t: c.weight.t.map((v) => (Number.isFinite(v) ? Number(v.toPrecision(4)) : null)) } : undefined,
        })),
      ),
    )
  } catch {
    // ignore
  }
}

let state: TransState = { dark: loadSnapshot(DARK_KEY), blank: loadSnapshot(BLANK_KEY), collecting: null, saved: loadSaved() }
const listeners = new Set<() => void>()
function set(patch: Partial<TransState>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function getTransState(): TransState {
  return state
}

export function subscribeTrans(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTrans(): TransState {
  return useSyncExternalStore(subscribeTrans, () => state)
}

function snap(): Snapshot {
  // Uncorrected spectrum: T is a ratio (response cancels) and energy weights apply the correction themselves
  return { nmMin: pipeline.nmMin, nmMax: pipeline.nmMax, values: Array.from(pipeline.uncorrected) }
}

// ---------- Live curve: rolling average of the camera frames ----------

export const TRANS_AVERAGE_OPTIONS = [1, 5, 10, 20, 50, 100]

const live = new RollingAverage()
let liveAxis: [number, number] = [0, 0]
let limits: { blank: StoredSnapshot; dark: StoredSnapshot | null; values: Float64Array } | null = null

function averageLive(): void {
  const { runtime, settings } = getState()
  const { blank, dark } = state
  if (!blank || !runtime.connected || !(settings.TransVisible || settings.TransOnGraph)) {
    live.clear()
    return
  }
  if (!limits || limits.blank !== blank || limits.dark !== dark) {
    const d = dark ? dark.values.reduce((a, b) => a + b, 0) / dark.values.length : 0
    limits = { blank, dark, values: changeLimits(blank.values.map((v) => v - d), blank.blockStd ?? null) }
    live.clear()
  }
  if (liveAxis[0] !== pipeline.nmMin || liveAxis[1] !== pipeline.nmMax) {
    liveAxis = [pipeline.nmMin, pipeline.nmMax]
    live.clear()
  }
  live.push(pipeline.uncorrected, settings.TransAverage, limits.values)
}
subscribeFrame(averageLive)

// Frames in the live curve now and when complete (null = nothing is averaged)
export function liveFrames(): { count: number; size: number } | null {
  const size = getState().settings.TransAverage
  return live.count && size > 1 ? { count: live.count, size } : null
}

// Spectrum of the sample: averaged live frames, or the spectrum of a file
function sampleSnap(): Snapshot {
  if (!getState().runtime.connected || !live.count) return snap()
  // The full number of frames also while they are still coming in: the grey areas must not move
  return { nmMin: pipeline.nmMin, nmMax: pipeline.nmMax, values: live.mean as unknown as number[], frames: getState().settings.TransAverage }
}

function store(kind: 'dark' | 'blank', s: StoredSnapshot | null) {
  persistSnapshot(kind === 'dark' ? DARK_KEY : BLANK_KEY, s)
  set(kind === 'dark' ? { dark: s, collecting: null } : { blank: s, collecting: null })
  // A new 100 % spectrum: show the result at once (a flat line at 100 % until a filter is put in)
  if (kind === 'blank') setSettings({ TransOnGraph: s !== null })
}

let stopCollecting: (() => void) | null = null

export function cancelCollect(): void {
  stopCollecting?.()
  stopCollecting = null
  if (state.collecting) set({ collecting: null })
}

// Average the live spectrum into the dark or 100 % spectrum; a spectrum from a file is taken as it is
function collect(kind: 'dark' | 'blank'): void {
  cancelCollect()
  const meta = () => ({ time: Date.now(), background: pipeline.background !== null })
  if (!getState().runtime.connected) {
    store(kind, { ...snap(), ...meta(), frames: 1 })
    return
  }
  // Running average of the Filters panel: start again, it may still hold light from before the click
  pipeline.averageCounter = 0
  let first = snap()
  let sum = new Float64Array(first.values.length)
  let squares = new Float64Array(first.values.length)
  let blockSum = new Float64Array(BLOCKS)
  let blockSquares = new Float64Array(BLOCKS)
  let frames = 0
  let start = performance.now()
  const target = Math.max(COLLECT_FRAMES, getState().settings.TransAverage)
  const std = (sq: Float64Array, s: Float64Array) => Array.from(sq, (x, i) => Math.sqrt(Math.max(0, x - (s[i] * s[i]) / frames) / (frames - 1)))
  set({ collecting: { kind, frames: 0, target } })
  stopCollecting = subscribeFrame(() => {
    if (!getState().runtime.connected) {
      cancelCollect() // camera gone, or a file was opened
      return
    }
    const v = pipeline.uncorrected
    if (v.length !== sum.length || pipeline.nmMin !== first.nmMin || pipeline.nmMax !== first.nmMax) {
      // Wavelength axis changed (grating moved, new calibration): start again
      first = snap()
      sum = new Float64Array(v.length)
      squares = new Float64Array(v.length)
      blockSum = new Float64Array(BLOCKS)
      blockSquares = new Float64Array(BLOCKS)
      frames = 0
      start = performance.now()
    }
    for (let i = 0; i < v.length; i++) {
      sum[i] += v[i]
      squares[i] += v[i] * v[i]
    }
    blockMeans(v).forEach((x, k) => {
      blockSum[k] += x
      blockSquares[k] += x * x
    })
    frames++
    if (frames >= target && performance.now() - start >= COLLECT_MS) {
      stopCollecting?.()
      stopCollecting = null
      store(kind, { nmMin: first.nmMin, nmMax: first.nmMax, values: Array.from(sum, (x) => x / frames), noise: std(squares, sum), blockStd: std(blockSquares, blockSum), ...meta(), frames })
    } else {
      set({ collecting: { kind, frames, target } })
    }
  })
}

export function saveDark(): void {
  collect('dark')
}
export function clearDark(): void {
  cancelCollect()
  store('dark', null)
}
export function saveBlank(): void {
  collect('blank')
}
export function clearBlank(): void {
  cancelCollect()
  store('blank', null)
}

// Something that makes the stored 100 % spectrum doubtful for the spectrum shown now (i18n key)
export function blankProblem(): string | null {
  const { blank, dark } = state
  if (!blank) return null
  const span = pipeline.nmMax - pipeline.nmMin
  const off = Math.max(Math.abs(pipeline.nmMin - blank.nmMin), Math.abs(pipeline.nmMax - blank.nmMax))
  // Spectra from files may cover different ranges; their common part is compared
  if (getState().runtime.fileMode === null && span > 0 && off > 0.01 * span) return 'Tr_WarnAxis'
  const bg = pipeline.background !== null
  if (bg !== blank.background || (dark && dark.background !== blank.background)) return 'Tr_WarnBackground'
  if (getState().runtime.connected) {
    if (getState().settings.AverageEnabled) return 'Tr_WarnAverage'
    if (blank.frames > 1 && blank.frames < getState().settings.TransAverage) return 'Tr_WarnFewFrames'
  }
  return null
}

// Transmittance on the samples of the spectrum shown now, for the main graph (null = mode off)
export function graphTransmission(): Float64Array | string | null {
  if (!state.blank || !getState().settings.TransOnGraph) return null
  return transmissionOnAxis(sampleSnap(), state.blank, state.dark)
}

// Live transmittance of the spectrum shown now against the 100 % snapshot
export function liveCurve(): TransCurve | string | null {
  if (!state.blank) return null
  return computeTransmission(sampleSnap(), state.blank, state.dark)
}

// Lamp spectrum used to weight energy shares: 100 % − dark, × response correction if calibrated
export function liveWeight(): TransCurve | null {
  if (!state.blank) return null
  const resp = getLightResponse()
  return weightCurve(state.blank, state.dark, resp ? (nm) => responseAt(resp, nm) : undefined)
}

export function saveSample(label: string): string | null {
  const c = liveCurve()
  if (c == null) return 'no-blank'
  if (typeof c === 'string') return c
  const used = new Set(state.saved.map((s) => s.color))
  const color = CURVE_COLORS.find((x) => !used.has(x)) ?? CURVE_COLORS[state.saved.length % CURVE_COLORS.length]
  const item: SavedCurve = {
    id: Date.now(),
    label: label || `Sample ${state.saved.length + 1}`,
    color,
    visible: true,
    curve: c,
    weight: liveWeight() ?? undefined,
    time: Date.now(),
  }
  const saved = [...state.saved, item].slice(-MAX_SAVED)
  persist(saved)
  set({ saved })
  return null
}

export function updateSaved(id: number, patch: Partial<Pick<SavedCurve, 'label' | 'visible'>>): void {
  const saved = state.saved.map((s) => (s.id === id ? { ...s, ...patch } : s))
  persist(saved)
  set({ saved })
}

export function removeSaved(id: number): void {
  const saved = state.saved.filter((s) => s.id !== id)
  persist(saved)
  set({ saved })
}
