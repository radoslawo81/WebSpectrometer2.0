// Grating model state (web-only): instrument setup, calibration points and the current dial reading.
// Survives page reloads (localStorage); the fit is recomputed on every change.
import { useSyncExternalStore } from 'react'
import { calibrationFor, DEFAULT_SETUP, fitGrating, type FitError, type GratingFit, type GratingPoint, type GratingSetup } from '../core/gratingModel'

import { getState, markCalibrated, setCalibration } from './store'

const STORAGE_KEY = 'webspectrometer.grating'

export interface GratingState {
  setup: GratingSetup
  points: GratingPoint[]
  dial: number | null // current scale ring reading, degrees
  autoApply: boolean // set the calibration whenever the dial reading changes
  fit: GratingFit | FitError
}

type Stored = Omit<GratingState, 'fit'>

function load(): Stored {
  const def: Stored = { setup: { ...DEFAULT_SETUP }, points: [], dial: null, autoApply: false }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return def
    const s = JSON.parse(raw) as Partial<Stored>
    return {
      setup: { ...DEFAULT_SETUP, ...(s.setup ?? {}) },
      points: Array.isArray(s.points) ? s.points.filter((p) => Number.isFinite(p.u) && Number.isFinite(p.nm)) : [],
      dial: typeof s.dial === 'number' ? s.dial : null,
      autoApply: !!s.autoApply,
    }
  } catch {
    return def
  }
}

function withFit(s: Stored): GratingState {
  return { ...s, fit: fitGrating(s.setup, s.points) }
}

let state: GratingState = withFit(load())
const listeners = new Set<() => void>()

function set(patch: Partial<Stored>): void {
  const next: Stored = {
    setup: patch.setup ?? state.setup,
    points: patch.points ?? state.points,
    dial: patch.dial !== undefined ? patch.dial : state.dial,
    autoApply: patch.autoApply ?? state.autoApply,
  }
  // Only refit when the inputs of the fit changed
  state = patch.setup || patch.points ? withFit(next) : { ...next, fit: state.fit }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore
  }
  for (const l of listeners) l()
}

export function useGrating(): GratingState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export function getGratingState(): GratingState {
  return state
}

export function fittedModel(): GratingFit | null {
  return typeof state.fit === 'string' ? null : state.fit
}

export function setGratingSetup(patch: Partial<GratingSetup>): void {
  set({ setup: { ...state.setup, ...patch } })
}

export function setDial(dial: number | null): void {
  set({ dial })
  if (state.autoApply && dial !== null) applyModel(dial)
}

export type ApplyResult = 'ok' | 'reversed' | 'nomodel' | 'nocamera' | 'implausible'

// Set the program's wavelength calibration from the model for a dial reading
export function applyModel(dial: number): ApplyResult {
  const fit = fittedModel()
  if (!fit) return 'nomodel'
  const st = getState()
  const n = st.runtime.numSamples
  if (!(n >= 10)) return 'nocamera'
  const { calibration, reversed } = calibrationFor(state.setup, fit.params, dial, n, st.settings.FlipH)
  // A model fitted on a wrong point can give an axis outside any real range: never apply it
  if (calibration.nms.some((v) => !Number.isFinite(v) || v <= 0 || v >= 4000)) return 'implausible'
  if (reversed) return 'reversed'
  setCalibration(calibration, n)
  markCalibrated()
  return 'ok'
}

export function setAutoApply(on: boolean): void {
  set({ autoApply: on })
}

export function addGratingPoint(p: Omit<GratingPoint, 'id'>): void {
  const id = state.points.reduce((m, q) => Math.max(m, q.id), 0) + 1
  set({ points: [...state.points, { ...p, id }] })
}

export function updateGratingPoint(id: number, patch: Partial<GratingPoint>): void {
  set({ points: state.points.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
}

export function removeGratingPoint(id: number): void {
  set({ points: state.points.filter((p) => p.id !== id) })
}

export function clearGratingPoints(): void {
  set({ points: [] })
}

// Whole model as JSON (setup + points) for saving to a file
export function exportGrating(): string {
  const { setup, points } = state
  return JSON.stringify({ type: 'WebSpectrometer grating model', version: 1, setup, points }, null, 2)
}

export function importGrating(text: string): boolean {
  try {
    const s = JSON.parse(text) as Partial<Stored>
    if (!s.setup || !Array.isArray(s.points)) return false
    set({ setup: { ...DEFAULT_SETUP, ...s.setup }, points: s.points.filter((p) => Number.isFinite(p.u) && Number.isFinite(p.nm)) })
    return true
  } catch {
    return false
  }
}
