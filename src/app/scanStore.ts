// Automatic scan (web-only): turn the grating step by step, wait until it rests, average the camera
// frames for the dwell time and add the result to the spectrum mosaic. Runs outside React, so the
// scan continues when the window is closed.
import { useSyncExternalStore } from 'react'
import { tileCentre, tileWidth } from '../core/mosaic'
import { DwellCollector, frameRange, planScan, scanTile, type ScanGeometry } from '../core/scan'
import { fitScanToLamp } from '../core/scanFit'
import { camera, subscribeRawFrame } from './engine'
import { fittedModel, getGratingState } from './gratingStore'
import { addScanTile, getMosaicState, replaceTiles, resetMosaicForScan } from './mosaicStore'
import { getState } from './store'
import { getTurntable, turntableCommand, TurntableError, type TurntableStatus } from './turntable'

export interface ScanConfig {
  from: number // nm
  to: number
  step: number // nm between neighbouring frames
  dwell: number // s at each position
  focal: number | null // mm, sets nm per pixel; null: from the grating model window
  offset: { nm: number; theta: number } | null // error of the turntable's scale, valid for this calibration of it
}

export interface ScanState {
  config: ScanConfig
  running: boolean
  checking: boolean // the calibration button is using the grating and the camera (see calRestore.ts)
  parking: boolean // `checking` is for parking, not for the calibration (see park.ts)
  phase: 'idle' | 'start' | 'move' | 'expose' | 'done' | 'stopped' | 'error'
  index: number // frames finished
  total: number
  nm: number | null // current centre
  frames: number // camera frames averaged at the last position
  clipped: number[] // centres of the frames with saturated pixels
  error: string | null
  lampFit: LampFit | 'none' | null // result of the last fit to lamp lines
}

const STORAGE_KEY = 'webspectrometer.scan'
export const DEFAULT_SCAN: ScanConfig = { from: 400, to: 700, step: 8, dwell: 2, focal: null, offset: null }
const SETTLE_MS = 500 // rest after the motor stops (the frame of the instrument flexes)
const RUN_UP_DEG = 2.5 // the first frame is approached from below by more than the play of the drive
const REACH_NM = 0.3 // accepted distance from the commanded position (one motor step ≈ 0.13 nm)

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export class ScanError extends Error {}
export class Stopped extends Error {}

function load(): ScanConfig {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<ScanConfig>
    const c = { ...DEFAULT_SCAN }
    for (const k of ['from', 'to', 'step', 'dwell'] as const) if (Number.isFinite(s[k])) c[k] = s[k] as number
    if (typeof s.focal === 'number' && s.focal > 1) c.focal = s.focal
    if (Number.isFinite(s.offset?.nm) && Number.isFinite(s.offset?.theta)) c.offset = s.offset as ScanConfig['offset']
    return c
  } catch {
    return { ...DEFAULT_SCAN }
  }
}

let state: ScanState = {
  config: load(),
  running: false,
  checking: false,
  parking: false,
  phase: 'idle',
  index: 0,
  total: 0,
  nm: null,
  frames: 0,
  clipped: [],
  error: null,
  lampFit: null,
}
let stopRequested = false
const listeners = new Set<() => void>()

function set(patch: Partial<ScanState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function useScan(): ScanState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export function getScanState(): ScanState {
  return state
}

export function subscribeScan(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

// Offset of the turntable's scale (nm) found on lamp lines: valid until the turntable is calibrated again
export function offsetFor(s: TurntableStatus): number {
  const o = state.config.offset
  return o && Math.abs(o.theta - s.theta) < 0.001 ? o.nm : 0
}

// Real wavelength at the frame centre = the turntable's reading + offset
export function trueNm(s: TurntableStatus): number {
  return s.nm + offsetFor(s)
}

export function setScanConfig(patch: Partial<ScanConfig>): void {
  set({ config: { ...state.config, ...patch } })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.config))
  } catch {
    // ignore
  }
}

// Geometry from the grating model window, the focal length from the last fit to lamp lines. Else the fitted focal length when it is close to the lens value
export function scanGeometry(): ScanGeometry {
  const { setup } = getGratingState()
  const f = fittedModel()?.params.focal
  return {
    lines: setup.lines,
    deviation: setup.deviation,
    focal: state.config.focal ?? (f !== undefined && Math.abs(f / setup.focal - 1) < 0.1 ? f : setup.focal),
    sensorWidth: setup.samples * setup.pixel * 1e-3,
  }
}

export interface LampFit {
  focal: number
  frames: number
  lines: number
}

// Correct the frames of the last scan (fluorescent lamp) on its Hg and Ar lines and keep the focal
// length and the offset of the turntable's scale for the next scans. `certain`: only when the
// spectrum surely is one of a mercury lamp (after a scan of an unknown source)
export function calibrateScan(certain = false): void {
  const { tiles } = getMosaicState()
  const fit = fitScanToLamp(tiles)
  const t = fit?.tiles.find((q) => q.motor && q.fixed)
  if (!fit || !t || (certain && !fit.mercury)) {
    if (!certain) set({ lampFit: 'none' })
    return
  }
  // nm per pixel goes with 1 / f: the focal length that gives this frame its corrected width
  const geo = scanGeometry()
  const [a, b] = frameRange(geo, tileCentre(t))
  const n = t.values.length
  const focal = Math.round(((geo.focal * (b - a) * (n - 1)) / n / tileWidth(t)) * 10) / 10
  replaceTiles(fit.tiles)
  // The frames may have been taken with an offset already applied: their label is the turntable's own reading
  const own = tiles.flatMap((q, i) => (q.motor && fit.tiles[i].fixed && q.hint !== null ? [tileCentre(fit.tiles[i]) - q.hint] : []))
  const theta = getTurntable().status?.theta
  setScanConfig({
    focal,
    offset: theta !== undefined && own.length ? { nm: own.reduce((a, b) => a + b, 0) / own.length, theta } : state.config.offset,
  })
  set({ lampFit: { focal, frames: fit.frames, lines: fit.lines.length } })
}

// Exposure time when the camera reports it (Player One bridge), ms
export function exposureMs(): number | null {
  const us = camera.poa?.info?.exposureUs?.value
  return us !== undefined ? us / 1000 : null
}

export function checkCamera(): void {
  const { runtime, settings } = getState()
  if (!runtime.connected || runtime.fileMode !== null || settings.SensorType !== 'WebCam') throw new ScanError('Sc_ErrCamera')
}

export function checkStop(): void {
  if (stopRequested) throw new Stopped()
}

// Move and wait until the motor rests; `exact`: the position must be the commanded one
export async function moveTo(nm: number, exact: boolean): Promise<TurntableStatus> {
  const s = await moveBy(`L ${nm.toFixed(3)}`)
  if (exact && Math.abs(s.nm - nm) > REACH_NM) throw new ScanError('Sc_ErrReach')
  return s
}

// Send a command for an absolute move and wait until the motor rests
export async function moveBy(cmd: string): Promise<TurntableStatus> {
  let s = await turntableCommand(cmd)
  if (!s.enabled) throw new ScanError('Sc_ErrDisabled')
  if (s.outsideLimits) throw new ScanError('Sc_ErrLimits')
  const travel = Math.abs(s.target - s.angle) + 2 * s.backlash
  const end = performance.now() + (travel / Math.max(0.1, s.speed)) * 2000 + 15000
  while (s.moving) {
    checkStop()
    if (performance.now() > end) throw new ScanError('Sc_ErrTimeout')
    await sleep(200)
    s = await turntableCommand('?')
  }
  return s
}

export function expose(dwellMs: number): Promise<DwellCollector> {
  return new Promise((resolve, reject) => {
    const col = new DwellCollector(performance.now() + SETTLE_MS, dwellMs)
    let lastFrame = performance.now()
    const finish = (err?: Error) => {
      unsubscribe()
      clearInterval(watch)
      if (err) reject(err)
      else resolve(col)
    }
    const unsubscribe = subscribeRawFrame((f) => {
      lastFrame = performance.now()
      if (col.add(f.samples, f.clipped, lastFrame, exposureMs())) finish()
      else if (col.frames !== state.frames) set({ frames: col.frames })
    })
    const watch = setInterval(() => {
      if (stopRequested) return finish(new Stopped())
      try {
        checkCamera()
      } catch (e) {
        return finish(e as Error)
      }
      if (performance.now() - lastFrame > 15000 + 3 * (exposureMs() ?? 5000)) finish(new ScanError('Sc_ErrNoFrames'))
    }, 200)
  })
}

export async function startScan(): Promise<void> {
  if (state.running || state.checking) return
  const { from, to, step, dwell } = state.config
  const geo = scanGeometry()
  const centres = planScan(geo, from, to, step)
  stopRequested = false
  set({ running: true, phase: 'start', index: 0, total: centres.length, nm: null, frames: 0, clipped: [], error: null, lampFit: null })
  let wake: WakeLockSentinel | null = null
  try {
    if (centres.length === 0) throw new ScanError('Sc_ErrPlan')
    checkCamera()
    const s0 = await turntableCommand('?')
    const off = offsetFor(s0)
    // The old frames go only once the camera and the turntable have answered
    // Same exposure everywhere: matching the intensity from frame to frame would only add drift
    resetMosaicForScan(!!camera.poa?.info?.exposureUs?.auto)
    wake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null
    await moveTo(Math.max(1, centres[0] - off - RUN_UP_DEG * Math.abs(s0.nmPerDeg)), false)
    for (let i = 0; i < centres.length; i++) {
      checkStop()
      set({ phase: 'move', nm: centres[i] })
      const at = await moveTo(centres[i] - off, true)
      checkStop()
      set({ phase: 'expose', nm: at.nm + off, frames: 0 })
      const col = await expose(dwell * 1000)
      // Somebody turned the knob during the exposure: the frame is smeared
      const after = await turntableCommand('?')
      if (after.moving || Math.abs(after.nm - at.nm) > 0.05) throw new ScanError('Sc_ErrMoved')
      const mean = col.mean()
      if (!mean) throw new ScanError('Sc_ErrNoFrames')
      addScanTile({ ...scanTile(geo, mean, at.nm + off), hint: Math.round(at.nm * 100) / 100 })
      set({ index: i + 1, frames: col.frames, clipped: col.clipped ? [...state.clipped, at.nm + off] : state.clipped })
    }
    calibrateScan(true)
    set({ phase: 'done' })
  } catch (e) {
    await turntableCommand('S').catch(() => undefined)
    if (e instanceof Stopped) set({ phase: 'stopped' })
    else if (e instanceof ScanError || e instanceof TurntableError) set({ phase: 'error', error: e.message })
    else {
      set({ phase: 'error', error: String(e) })
    }
  } finally {
    void wake?.release().catch(() => undefined)
    set({ running: false })
  }
}

export function stopScan(): void {
  if (state.running || state.checking) stopRequested = true
}

// Reserve the grating for the calibration or the parking button; false when a scan is using it
export function setChecking(checking: boolean, parking = false): boolean {
  if (state.running || (checking && state.checking)) return false
  if (checking) stopRequested = false
  set({ checking, parking: checking && parking })
  return true
}
