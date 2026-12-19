// Player One camera through the local bridge (bridge/poa_bridge.py): WebSocket on localhost.
// The bridge reads only the sensor rows of the ROI strip in RAW16 and sends them as binary frames;
// exposure, gain and offset go back as JSON commands. To the rest of the app the camera looks like
// a MediaStreamTrack (exposureTime in 100 µs units, gain), so the Video controls and Frame stacking
// windows work unchanged.

export const POA_DEVICE = 'poa' // VideoInDevice value that selects the bridge
export const POA_BRIDGE_URL = 'ws://127.0.0.1:8765'
const MAGIC = 0x46414f50 // 'POAF'
const HEADER = 16
// Slider range cap for the track-like controls (100 µs units): 10 s; longer exposures go through stacking
const MAX_SLIDER_EXPOSURE_100US = 100_000

export interface PoaRange {
  min: number
  max: number
  default: number
  value: number
  auto: boolean
  canAuto: boolean
}

export interface PoaInfo {
  model: string
  sensor: string
  sn: string
  maxWidth: number
  maxHeight: number
  bitDepth: number
  pixelSize: number
  usb3: boolean
  sdk: string
  roi: { y: number; h: number; width: number }
  exposureUs: PoaRange | null
  gain: PoaRange | null
  offset: PoaRange | null
  temperature: number | null
}

export interface PoaFrame {
  pixels: Uint16Array // width × height, row-major
  width: number
  height: number
  y0: number // first sensor row of this strip
  fullHeight: number
}

export class PoaBridge {
  private ws: WebSocket | null = null
  info: PoaInfo | null = null
  lastError = ''
  onFrame: ((f: PoaFrame) => void) | null = null
  onInfo: ((i: PoaInfo) => void) | null = null
  onClose: ((reason: string) => void) | null = null
  private sentRoi = ''
  // Values the user just set: a periodic info message that left the bridge before the change was applied
  // must not throw the slider back for a moment
  private localSetAt: Partial<Record<'exposureUs' | 'gain' | 'offset', number>> = {}

  private keepRecentLocal(next: PoaInfo): PoaInfo {
    const prev = this.info
    const now = performance.now()
    if (prev) {
      for (const k of ['exposureUs', 'gain', 'offset'] as const) {
        const t = this.localSetAt[k]
        const p = prev[k]
        const n = next[k]
        if (t !== undefined && now - t < 1500 && p && n) {
          n.value = p.value
          if (k === 'exposureUs') n.auto = p.auto
        }
      }
    }
    return next
  }

  connect(url = POA_BRIDGE_URL, timeoutMs = 8000): Promise<PoaInfo> {
    this.close()
    return new Promise((resolve, reject) => {
      let settled = false
      const ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'
      this.ws = ws
      const fail = (msg: string) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          ws.close()
        } catch {
          // ignore
        }
        if (this.ws === ws) this.ws = null
        reject(new PoaBridgeError(msg))
      }
      const timer = setTimeout(() => fail('timeout'), timeoutMs)
      ws.onerror = () => fail('unreachable')
      ws.onclose = () => {
        if (!settled) fail(this.lastError || 'unreachable')
        else if (this.ws === ws) {
          this.ws = null
          this.onClose?.(this.lastError || 'closed')
        }
      }
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          let msg: { type?: string; message?: string } & Partial<PoaInfo>
          try {
            msg = JSON.parse(ev.data)
          } catch {
            return
          }
          if (msg.type === 'info') {
            this.info = this.keepRecentLocal(msg as PoaInfo)
            this.onInfo?.(this.info)
            if (!settled) {
              settled = true
              clearTimeout(timer)
              resolve(this.info)
            }
          } else if (msg.type === 'error') {
            this.lastError = msg.message ?? 'error'
            if (!settled) fail(this.lastError)
          }
          return
        }
        const buf = ev.data as ArrayBuffer
        if (buf.byteLength < HEADER) return
        const dv = new DataView(buf)
        if (dv.getUint32(0, true) !== MAGIC) return
        const width = dv.getUint16(4, true)
        const height = dv.getUint16(6, true)
        if (buf.byteLength < HEADER + width * height * 2) return
        this.onFrame?.({
          pixels: new Uint16Array(buf, HEADER, width * height),
          width,
          height,
          y0: dv.getUint16(8, true),
          fullHeight: dv.getUint16(10, true),
        })
      }
    })
  }

  close(): void {
    const ws = this.ws
    this.ws = null
    this.info = null
    this.sentRoi = ''
    this.lastError = ''
    if (ws) {
      ws.onclose = null
      ws.close()
    }
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN
  }

  private send(obj: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj))
  }

  // Sensor rows to read out (the bridge rounds to even numbers); h = 0 reads the full frame
  setRoi(y: number, h: number): void {
    const key = `${y}:${h}`
    if (key === this.sentRoi) return
    this.sentRoi = key
    this.send({ cmd: 'roi', y, h })
  }

  set(values: { exposureUs?: number; gain?: number; offset?: number; autoExposure?: boolean }): void {
    // Optimistic local update so the UI follows at once; the bridge confirms with a fresh info message
    const i = this.info
    const now = performance.now()
    if (values.exposureUs !== undefined || values.autoExposure !== undefined) this.localSetAt.exposureUs = now
    if (values.gain !== undefined) this.localSetAt.gain = now
    if (values.offset !== undefined) this.localSetAt.offset = now
    if (i) {
      if (values.exposureUs !== undefined && i.exposureUs) {
        i.exposureUs.value = values.exposureUs
        if (values.autoExposure === undefined) i.exposureUs.auto = false
      }
      if (values.autoExposure !== undefined && i.exposureUs) i.exposureUs.auto = values.autoExposure
      if (values.gain !== undefined && i.gain) i.gain.value = values.gain
      if (values.offset !== undefined && i.offset) i.offset.value = values.offset
    }
    this.send({ cmd: 'set', ...values })
  }

  // MediaStreamTrack look-alike for the windows that drive exposure and gain through the track
  makeTrack(): MediaStreamTrack {
    const getCapabilities = () => {
      const i = this.info
      const caps: Record<string, unknown> = {}
      if (i?.exposureUs) {
        caps.exposureMode = i.exposureUs.canAuto ? ['manual', 'continuous'] : ['manual']
        caps.exposureTime = {
          min: Math.max(1, Math.ceil(i.exposureUs.min / 100)),
          max: Math.min(MAX_SLIDER_EXPOSURE_100US, Math.floor(i.exposureUs.max / 100)),
          step: 1,
        }
      }
      if (i?.gain) caps.gain = { min: i.gain.min, max: i.gain.max, step: 1 }
      if (i) {
        caps.width = { min: i.roi.width, max: i.roi.width }
        caps.height = { min: i.maxHeight, max: i.maxHeight }
      }
      return caps
    }
    const getSettings = () => {
      const i = this.info
      const s: Record<string, unknown> = {}
      if (i?.exposureUs) {
        s.exposureMode = i.exposureUs.auto ? 'continuous' : 'manual'
        s.exposureTime = i.exposureUs.value / 100
      }
      if (i?.gain) s.gain = i.gain.value
      if (i) {
        s.width = i.roi.width
        s.height = i.maxHeight
        s.deviceId = POA_DEVICE
      }
      return s
    }
    const applyConstraints = (c?: MediaTrackConstraints) => {
      for (const set of [c ?? {}, ...((c?.advanced as Record<string, unknown>[] | undefined) ?? [])]) {
        const v = set as Record<string, unknown>
        const out: { exposureUs?: number; gain?: number; autoExposure?: boolean } = {}
        if (v.exposureMode === 'continuous') out.autoExposure = true
        if (v.exposureMode === 'manual') out.autoExposure = false
        if (typeof v.exposureTime === 'number') out.exposureUs = Math.round(v.exposureTime * 100)
        if (typeof v.gain === 'number') out.gain = Math.round(v.gain)
        if (Object.keys(out).length) this.set(out)
      }
      return Promise.resolve()
    }
    const label = this.info ? `${this.info.model} (${this.info.sensor})` : 'Player One'
    return {
      kind: 'video',
      label,
      readyState: 'live',
      getCapabilities,
      getSettings,
      // Non-standard: the camera's own defaults (exposureTime in 100 µs units), used by the Default buttons
      getDefaults: () => {
        const i = this.info
        const d: Record<string, number> = {}
        if (i?.exposureUs) d.exposureTime = Math.max(1, Math.round(i.exposureUs.default / 100))
        if (i?.gain) d.gain = i.gain.default
        return d
      },
      applyConstraints,
      getConstraints: () => ({}),
      stop: () => undefined,
    } as unknown as MediaStreamTrack
  }
}

export class PoaBridgeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PoaBridgeError'
  }
}
