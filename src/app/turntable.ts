// Motorized grating (web-only): ObrotnicaSolEx firmware (ESP8266 + TMC2209) over Wi-Fi (HTTP) or
// USB (Web Serial, 115200). Both take the same text commands and answer each with one JSON status.
//
// Wi-Fi from the online (HTTPS) app: Chrome 142+ allows plain-HTTP requests to a private IP address or
// a .local name after the user accepts its "local network" prompt.
import { useSyncExternalStore } from 'react'

export interface TurntableStatus {
  angle: number // degrees
  nm: number // wavelength at the frame centre
  nmPerDeg: number
  target: number // degrees
  moving: boolean
  enabled: boolean
  speed: number // degrees per second
  backlash: number
  theta: number // offset of its wavelength scale, degrees: changes when the turntable is calibrated
  outsideLimits: boolean
  parked?: boolean // rests where the motor cannot jump at power-up, and its position is stored
  parkPhase?: number // -1: not known until the turntable was switched off and on; undefined: older firmware
}

export type TurntableLink = 'wifi' | 'usb'

export interface TurntableState {
  link: TurntableLink
  host: string
  phase: 'off' | 'connecting' | 'on'
  status: TurntableStatus | null
  error: string | null // i18n key or message of the device
  known: boolean // a turntable was set up in this browser: its button is shown in the toolbar
}

const STORAGE_KEY = 'webspectrometer.turntable'
const PROMPT_TIMEOUT = 60000 // the first request waits for the user's answer to Chrome's prompt
const TIMEOUT = 4000
const USB_BOOT_TIMEOUT = 25000 // opening the port may restart the board (Wi-Fi setup takes up to 15 s)

export class TurntableError extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function parseReply(text: string): TurntableStatus {
  let j: Partial<TurntableStatus> & { error?: string }
  try {
    j = JSON.parse(text)
  } catch {
    throw new TurntableError('Tt_ErrReply')
  }
  if (j.error) throw new TurntableError(j.error)
  if (typeof j.nm !== 'number' || typeof j.angle !== 'number' || typeof j.moving !== 'boolean') throw new TurntableError('Tt_ErrReply')
  return j as TurntableStatus
}

interface Transport {
  request(cmd: string, timeoutMs: number): Promise<string>
  close(): Promise<void>
}

class HttpTransport implements Transport {
  constructor(private host: string) {}

  async request(cmd: string, timeoutMs: number): Promise<string> {
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      // targetAddressSpace: tells Chrome before the connection that this is a local device, so the
      // request is not blocked as mixed content (ignored by browsers that do not know it)
      const space = /^(localhost|127\.)/.test(this.host) ? 'loopback' : 'local'
      const init = { signal: ctl.signal, cache: 'no-store', targetAddressSpace: space } as RequestInit
      const r = await fetch(`http://${this.host}/api/cmd?c=${encodeURIComponent(cmd)}`, init)
      if (!r.ok) throw new TurntableError('Tt_ErrReply')
      return await r.text()
    } catch (e) {
      throw e instanceof TurntableError ? e : new TurntableError('Tt_ErrWifi')
    } finally {
      clearTimeout(timer)
    }
  }

  async close(): Promise<void> {}
}

class SerialTransport implements Transport {
  private waiting: ((line: string) => void) | null = null
  private closed = false
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null

  private constructor(private port: SerialPort) {}

  static async open(): Promise<SerialTransport> {
    if (!('serial' in navigator)) throw new TurntableError('Tt_ErrNoSerial')
    let port: SerialPort
    try {
      port = await navigator.serial.requestPort()
    } catch {
      throw new TurntableError('Tt_ErrNoPort')
    }
    try {
      await port.open({ baudRate: 115200 })
    } catch {
      throw new TurntableError('Tt_ErrPortBusy')
    }
    // Both lines released: the board's auto-reset circuit stays inactive
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => undefined)
    const s = new SerialTransport(port)
    void s.readLoop()
    return s
  }

  private async readLoop(): Promise<void> {
    const dec = new TextDecoder()
    let buf = ''
    while (!this.closed && this.port.readable) {
      this.reader = this.port.readable.getReader()
      try {
        for (;;) {
          const { value, done } = await this.reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          let i: number
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim()
            buf = buf.slice(i + 1)
            // Boot messages ({"ip":…}, ROM noise) are not answers to a command
            if (line.startsWith('{"angle"') || line.startsWith('{"error"')) this.waiting?.(line)
          }
        }
      } catch {
        // framing error or board unplugged: `readable` tells which
      } finally {
        this.reader.releaseLock()
      }
      if (!this.port.readable) break
    }
  }

  async request(cmd: string, timeoutMs: number): Promise<string> {
    const writer = this.port.writable?.getWriter()
    if (!writer) throw new TurntableError('Tt_ErrUsb')
    let timer: ReturnType<typeof setTimeout> | undefined
    const reply = new Promise<string>((resolve, reject) => {
      this.waiting = resolve
      timer = setTimeout(() => reject(new TurntableError('Tt_ErrUsb')), timeoutMs)
    })
    try {
      await writer.write(new TextEncoder().encode(`${cmd}\n`))
    } catch {
      clearTimeout(timer)
      this.waiting = null
      throw new TurntableError('Tt_ErrUsb')
    } finally {
      writer.releaseLock()
    }
    try {
      return await reply
    } finally {
      clearTimeout(timer)
      this.waiting = null
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.reader?.cancel().catch(() => undefined)
    await this.port.close().catch(() => undefined)
  }
}

// ---------------------------------------------------------------------------------------------

function load(): Pick<TurntableState, 'link' | 'host' | 'known'> {
  const def = { link: 'wifi' as TurntableLink, host: 'obrotnica.local', known: false }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return def
    const s = JSON.parse(raw) as Partial<TurntableState>
    return { known: true, link: s.link === 'usb' ? 'usb' : 'wifi', host: typeof s.host === 'string' && s.host ? s.host : def.host }
  } catch {
    return def
  }
}

let state: TurntableState = { ...load(), phase: 'off', status: null, error: null }
let transport: Transport | null = null
// One request at a time: the serial protocol has no request numbers and the board serves one client
let queue: Promise<unknown> = Promise.resolve()
const listeners = new Set<() => void>()

function set(patch: Partial<TurntableState>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function useTurntable(): TurntableState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export function subscribeTurntable(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function getTurntable(): TurntableState {
  return state
}

export function configureTurntable(patch: Partial<Pick<TurntableState, 'link' | 'host'>>): void {
  if (patch.host !== undefined) patch = { ...patch, host: patch.host.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') }
  set(patch)
  save()
}

function save(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ link: state.link, host: state.host }))
  } catch {
    // ignore
  }
}

function exchange(tr: Transport, cmd: string, timeoutMs: number): Promise<TurntableStatus> {
  const run = queue.then(async () => parseReply(await tr.request(cmd, timeoutMs)))
  queue = run.catch(() => undefined)
  return run
}

// `tries` > 1 only for commands that may be repeated safely (status, absolute moves, stop)
export async function turntableCommand(cmd: string, tries = 3): Promise<TurntableStatus> {
  for (let i = 1; ; i++) {
    const tr = transport
    if (!tr) throw new TurntableError('Tt_ErrOff')
    try {
      const status = await exchange(tr, cmd, TIMEOUT)
      if (transport === tr) set({ status, error: null })
      return status
    } catch (e) {
      const linkError = e instanceof TurntableError && e.message.startsWith('Tt_')
      if (!linkError || i >= tries) throw e
      await sleep(300)
    }
  }
}

export async function connectTurntable(): Promise<void> {
  await disconnectTurntable()
  set({ phase: 'connecting', error: null, status: null })
  let tr: Transport | null = null
  try {
    if (state.link === 'usb') {
      tr = await SerialTransport.open()
      // The board may be restarting: ask until it answers
      const end = performance.now() + USB_BOOT_TIMEOUT
      for (;;) {
        try {
          const status = await exchange(tr, '?', 1500)
          set({ status })
          break
        } catch (e) {
          if (performance.now() > end) throw e
        }
      }
    } else {
      tr = new HttpTransport(state.host)
      set({ status: await exchange(tr, '?', PROMPT_TIMEOUT) })
    }
    transport = tr
    set({ phase: 'on', known: true })
    save()
  } catch (e) {
    await tr?.close()
    set({ phase: 'off', status: null, error: e instanceof Error ? e.message : String(e) })
  }
}

export async function disconnectTurntable(): Promise<void> {
  const tr = transport
  transport = null
  set({ phase: 'off', status: null })
  await tr?.close()
}
