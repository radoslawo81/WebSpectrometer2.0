// Turning the grating by hand from the turntable panel (web-only). A command is only sent here: the
// position is read by the polling in liveAxis.ts, so several clicks add up as on the turntable itself.
import { showNotice } from './notice'
import { getScanState, offsetFor, ScanError, stopScan } from './scanStore'
import { getTurntable, turntableCommand } from './turntable'

async function drive(cmd: string, tries?: number): Promise<void> {
  const scan = getScanState()
  if (scan.running || scan.checking) return
  showNotice(null)
  try {
    const s = await turntableCommand(cmd, tries)
    if (!s.enabled) throw new ScanError('Sc_ErrDisabled')
    if (s.outsideLimits) throw new ScanError('Sc_ErrLimits')
  } catch (e) {
    showNotice({ kind: 'error', keys: [e instanceof Error ? e.message : String(e)], vars: {} })
  }
}

// Not repeated after a lost answer: the grating would turn twice
export const turnBy = (deg: number) => drive(`M ${deg}`, 1)

export const turnToAngle = (deg: number) => drive(`G ${deg}`)

// `nm`: on the scale of the live axis, which includes the offset found on lamp lines
export function turnToNm(nm: number): Promise<void> {
  const s = getTurntable().status
  return drive(`L ${(nm - (s ? offsetFor(s) : 0)).toFixed(3)}`)
}

// Works at any time. A scan and the calibration stop the motor themselves once they notice the request
export async function stopTurning(): Promise<void> {
  const { running, checking, parking } = getScanState()
  stopScan()
  if (running || (checking && !parking)) return
  try {
    await turntableCommand('S')
  } catch (e) {
    showNotice({ kind: 'error', keys: [e instanceof Error ? e.message : String(e)], vars: {} })
  }
}
