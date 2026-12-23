// Spectrum mosaic tiles (web-only). Tiles and options survive page reloads (localStorage);
// the assembled mosaic is recomputed on every change.
import { useSyncExternalStore } from 'react'
import { assembleMosaic, DEFAULT_MOSAIC_OPTIONS, type MosaicOptions, type MosaicResult, type MosaicTile } from '../core/mosaic'
import { parseDataText } from '../core/files'
import { pipeline } from './engine'
import { getState } from './store'

const STORAGE_KEY = 'webspectrometer.mosaic'

export interface MosaicState {
  tiles: MosaicTile[]
  options: MosaicOptions
  result: MosaicResult | null
}

interface StoredTile extends Omit<MosaicTile, 'values'> {
  values: number[]
}

function load(): { tiles: MosaicTile[]; options: MosaicOptions } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { tiles: [], options: { ...DEFAULT_MOSAIC_OPTIONS } }
    const s = JSON.parse(raw) as { tiles?: StoredTile[]; options?: Partial<MosaicOptions> }
    const tiles = (s.tiles ?? [])
      .filter((t) => Array.isArray(t.values) && t.values.length > 10 && t.step > 0)
      .map((t) => ({ ...t, values: Float64Array.from(t.values) }))
    return { tiles, options: { ...DEFAULT_MOSAIC_OPTIONS, ...(s.options ?? {}) } }
  } catch {
    return { tiles: [], options: { ...DEFAULT_MOSAIC_OPTIONS } }
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function persist(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      const tiles: StoredTile[] = state.tiles.map((t) => ({
        ...t,
        values: Array.from(t.values, (v) => Math.round(v * 10) / 10),
      }))
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ tiles, options: state.options }))
    } catch {
      // storage full or blocked: tiles stay in memory only
    }
  }, 300)
}

const init = load()
let state: MosaicState = { ...init, result: assembleMosaic(init.tiles, init.options) }
const listeners = new Set<() => void>()

function set(tiles: MosaicTile[], options: MosaicOptions): void {
  state = { tiles, options, result: assembleMosaic(tiles, options) }
  persist()
  for (const l of listeners) l()
}

export function useMosaic(): MosaicState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export function getMosaicState(): MosaicState {
  return state
}

function nextId(): number {
  return state.tiles.reduce((m, t) => Math.max(m, t.id), 0) + 1
}

// The spectrum as currently shown (live camera or a loaded / stacked spectrum), on its own axis
export function currentSpectrumTile(): MosaicTile | null {
  const n = pipeline.numSamples
  if (n < 10 || !(pipeline.nmMax > pipeline.nmMin)) return null
  const values = Float64Array.from(pipeline.spatialFiltered)
  let any = false
  for (let i = 0; i < n; i++) {
    if (values[i] !== 0) {
      any = true
      break
    }
  }
  if (!any) return null
  return {
    id: 0,
    name: '',
    nm0: pipeline.nmMin,
    step: (pipeline.nmMax - pipeline.nmMin) / n,
    values,
    fixed: false,
    hint: null,
  }
}

// The turntable's own reading (nm) while the live scale follows it, else null
let turntableReading: number | null = null
export function setTurntableReading(nm: number | null): void {
  turntableReading = nm
}

export function captureTile(name: string, hint: number | null, fixed: boolean): boolean {
  const t = currentSpectrumTile()
  if (!t) return false
  const id = nextId()
  // The scale follows the turntable: the frame already lies where the motor says, like those of a scan
  const own = turntableReading !== null && getState().runtime.fileMode === null
  const place = own ? { motor: true, hint: Math.round((turntableReading as number) * 100) / 100 } : { hint }
  set([...state.tiles, { ...t, id, name: name || `#${id}`, fixed, ...place }], state.options)
  return true
}

// Automatic scan: start with an empty mosaic, then add frames with their own axis
export function resetMosaicForScan(matchGain: boolean): void {
  set([], { ...state.options, matchGain })
}

export function addScanTile(t: MosaicTile): void {
  const id = nextId()
  set([...state.tiles, { ...t, id, name: `#${id}` }], state.options)
}

export function replaceTiles(tiles: MosaicTile[]): void {
  set(tiles, state.options)
}

// Add spectrum files (CSV/TXT saved by this app or Theremino Spectrometer); returns names that could not be read
export async function addTileFiles(files: File[]): Promise<string[]> {
  const bad: string[] = []
  const tiles = [...state.tiles]
  let id = nextId()
  for (const f of files) {
    const { nms, values } = parseDataText(await f.text())
    const n = values.length
    if (n < 10 || !(nms[n - 1] > nms[0])) {
      bad.push(f.name)
      continue
    }
    tiles.push({
      id: id++,
      name: f.name.replace(/\.(csv|txt)$/i, ''),
      nm0: nms[0],
      step: (nms[n - 1] - nms[0]) / (n - 1),
      values: Float64Array.from(values),
      fixed: false,
      hint: null,
    })
  }
  set(tiles, state.options)
  return bad
}

export function updateTile(id: number, patch: Partial<Pick<MosaicTile, 'fixed' | 'hint' | 'name'>>): void {
  set(
    state.tiles.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    state.options,
  )
}

export function removeTile(id: number): void {
  set(
    state.tiles.filter((t) => t.id !== id),
    state.options,
  )
}

export function moveTile(id: number, dir: -1 | 1): void {
  const i = state.tiles.findIndex((t) => t.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= state.tiles.length) return
  const tiles = [...state.tiles]
  ;[tiles[i], tiles[j]] = [tiles[j], tiles[i]]
  set(tiles, state.options)
}

export function clearTiles(): void {
  set([], state.options)
}

export function setMosaicOptions(patch: Partial<MosaicOptions>): void {
  set(state.tiles, { ...state.options, ...patch })
}
