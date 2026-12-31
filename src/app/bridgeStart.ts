// "Bridge Windows" / "Bridge macOS" buttons (web-only). A web page cannot run a program, so the button
// opens webspectrometer-bridge://, which bridge/install_button_* registers once on the computer to
// start the Player One bridge. The page is not told whether that worked: it tries to connect instead.
import { useSyncExternalStore } from 'react'
import { POA_DEVICE, PoaBridgeError } from '../camera/poaBridge'
import { connectCamera, disconnectCamera } from './engine'
import { showNotice } from './notice'
import { getState, setSettings } from './store'

export type BridgeOs = 'windows' | 'mac'

const START_URL = 'webspectrometer-bridge://start'
const HINT_MS = 5000 // no bridge by then: show the one-time setup
const GIVE_UP_MS = 45000 // Chrome's question and the start of Python take a while
const RETRY_MS = 1000

const REPO = 'https://github.com/radoslawo81/WebSpectrometer2.0'
export const INSTALL: Record<BridgeOs, string> = {
  mac: `[ -d ~/WebSpectrometer2.0 ] || git clone ${REPO} ~/WebSpectrometer2.0; cd ~/WebSpectrometer2.0 && git checkout main && git pull && bridge/install_button_mac.sh`,
  windows: `cd ~; Invoke-WebRequest ${REPO}/archive/refs/heads/main.zip -OutFile ws.zip; Expand-Archive ws.zip -DestinationPath . -Force; powershell -ExecutionPolicy Bypass -File WebSpectrometer2.0-main\\bridge\\install_button_windows.ps1`,
}

export function thisOs(): BridgeOs | null {
  const p = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform
  return /^win/i.test(p) ? 'windows' : /^mac/i.test(p) ? 'mac' : null
}

let starting = false
const listeners = new Set<() => void>()

function setStarting(v: boolean): void {
  starting = v
  for (const l of listeners) l()
}

export function useBridgeStarting(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => starting,
  )
}

const usingBridge = () => getState().runtime.connected && getState().settings.VideoInDevice === POA_DEVICE

export function cancelBridgeStart(): void {
  setStarting(false)
  showNotice(null)
}

export async function startBridge(os: BridgeOs): Promise<void> {
  if (starting) return
  if (usingBridge()) {
    showNotice({ kind: 'ok', keys: ['Br_Running'], vars: {} })
    return
  }
  setStarting(true)
  showNotice(null)
  // First, while the click still counts as the user's action
  window.location.href = START_URL
  const begin = performance.now()
  let hinted = false
  try {
    if (getState().runtime.connected) await disconnectCamera()
    setSettings({ SensorType: 'WebCam', VideoInDevice: POA_DEVICE })
    while (starting) {
      try {
        await connectCamera()
        showNotice({ kind: 'ok', keys: ['Br_Connected'], vars: {} })
        return
      } catch (e) {
        if (usingBridge()) return showNotice(null) // connected by hand in the meantime
        if (getState().settings.VideoInDevice !== POA_DEVICE) return showNotice(null) // another camera was chosen
        const off = e instanceof PoaBridgeError ? e.message === 'unreachable' || e.message === 'timeout' : (e as Error)?.message === 'connect cancelled'
        if (!off) {
          showNotice({ kind: 'error', keys: ['Br_CameraError'], vars: { err: e instanceof Error ? e.message : String(e) } })
          return
        }
      }
      if (!starting) return
      const waited = performance.now() - begin
      if (waited > GIVE_UP_MS) {
        showNotice({ kind: 'error', keys: ['Br_Failed', `Br_Install_${os}`], vars: {}, copy: INSTALL[os] })
        return
      }
      if (!hinted && waited > HINT_MS) {
        hinted = true
        showNotice({ kind: 'info', keys: ['Br_Waiting', `Br_Install_${os}`], vars: {}, copy: INSTALL[os] })
      }
      await new Promise((r) => setTimeout(r, RETRY_MS))
    }
  } finally {
    setStarting(false)
  }
}
