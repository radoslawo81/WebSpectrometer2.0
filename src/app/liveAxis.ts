// Live wavelength axis from the motorized grating (web-only): while the turntable is connected, the
// program's calibration follows its position (grating equation + offset found on lamp lines), so the
// scale of the live spectrum moves together with the spectrum.
import { useSyncExternalStore } from 'react'
import { axisCalibration } from '../core/scan'
import { holdAveraging } from './engine'
import { setTurntableReading } from './mosaicStore'
import { exposureMs, getScanState, scanGeometry, subscribeScan, trueNm } from './scanStore'
import { getState, markCalibrated, setCalibration } from './store'
import { getTurntable, subscribeTurntable, turntableCommand } from './turntable'

const STORAGE_KEY = 'webspectrometer.liveAxis'
const POLL_MOVING = 150 // ms
const POLL_REST = 500
const POLL_LOST = 5000
const MOVED_NM = 0.02
const SETTLE_MS = 500 // the frame of the instrument flexes for a moment after a move

interface Stored {
  on: boolean
  before: { fractions: number[]; nms: number[] } | null // user's own calibration, put back when switched off
  applied: number[] | null // wavelengths set here last: tells them from a calibration made by the user
}

export interface LiveAxisState {
  on: boolean
  lost: boolean // the turntable does not answer: the scale may be out of date
}

function load(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Stored>
    return { on: s.on !== false, before: s.before ?? null, applied: s.applied ?? null }
  } catch {
    return { on: true, before: null, applied: null }
  }
}

const stored = load()
let state: LiveAxisState = { on: stored.on, lost: false }
let key = '' // position and geometry of the axis now set
let lastNm: number | null = null
const listeners = new Set<() => void>()

function set(patch: Partial<LiveAxisState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // ignore
  }
}

export function useLiveAxis(): LiveAxisState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

// The turntable sets the scale now, so another calibration lasts only until the grating moves
export function liveAxisActive(): boolean {
  return state.on && getTurntable().phase === 'on'
}

function follow(): void {
  const { phase, status } = getTurntable()
  if (!state.on || phase !== 'on' || !status) {
    key = ''
    lastNm = null
    setTurntableReading(null)
    return
  }
  setTurntableReading(status.nm)
  const centre = trueNm(status)
  // A frame exposed while the grating moved belongs to no single position: averaging starts again
  if (status.moving || (lastNm !== null && Math.abs(status.nm - lastNm) > MOVED_NM)) {
    holdAveraging(SETTLE_MS + (exposureMs() ?? 500))
  }
  lastNm = status.nm
  const geo = scanGeometry()
  const n = getState().runtime.numSamples
  const next = [centre.toFixed(3), n, ...Object.values(geo)].join(' ')
  if (next === key) return
  const calibration = axisCalibration(geo, centre, n)
  if (!calibration) return // beyond the grating's reach
  key = next
  const { calibration: old, calibrationSamples } = getState()
  if (!stored.applied || old.nms.join() !== stored.applied.join()) {
    stored.before = { fractions: old.bins.map((b) => b / calibrationSamples), nms: [...old.nms] }
  }
  stored.applied = calibration.nms
  persist()
  setCalibration(calibration, n)
  markCalibrated()
}

// Set the axis again from the turntable, also when another calibration was loaded in the meantime
export function renewLiveAxis(): void {
  setLiveAxis(true)
  key = ''
  follow()
}

export function setLiveAxis(on: boolean): void {
  if (on === state.on) return
  stored.on = on
  set({ on })
  if (!on && stored.before) {
    const { calibration, calibrationSamples: n } = getState()
    // Only when the axis is still the one set here
    if (stored.applied && calibration.nms.join() === stored.applied.join()) {
      setCalibration({ bins: stored.before.fractions.map((f) => f * n), nms: stored.before.nms }, n)
    }
    stored.before = null
    stored.applied = null
  }
  persist()
  follow()
}

// Ask for the position also outside a scan (which asks by itself): the knob can be turned at any time,
// and the turntable panel shows the position also when the axis does not follow it
async function poll(): Promise<void> {
  let wait = POLL_REST
  if (getTurntable().phase === 'on' && !getScanState().running) {
    const before = getTurntable().status?.nm
    try {
      const s = await turntableCommand('?', 2)
      if (state.lost) set({ lost: false })
      if (s.moving || s.nm !== before) wait = POLL_MOVING
    } catch {
      if (getTurntable().phase === 'on') {
        set({ lost: true })
        wait = POLL_LOST
      }
    }
  } else if (state.lost) set({ lost: false })
  setTimeout(() => void poll(), wait)
}

export function startLiveAxis(): void {
  subscribeTurntable(follow)
  subscribeScan(follow) // focal length or offset changed
  void poll()
}
