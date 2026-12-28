// "Restore calibration" button (web-only): connect the turntable, put back the calibration saved in
// it, let the nm axis follow, then check the scale on a fluorescent lamp if one is in front of the slit.
//
// The saved numbers cannot help when the grating slipped against the motor (power cycle, turned by
// hand): only the lamp shows that. Two independent sightings are required before anything is
// changed: the 577/579 nm pair and then the 546 nm line at the place that follows from it.
import { scanTile } from '../core/scan'
import type { MosaicTile } from '../core/mosaic'
import { greenLineOffset, yellowPairOffset } from '../core/scanFit'
import { renewLiveAxis } from './liveAxis'
import { showNotice } from './notice'
import { checkCamera, expose, moveBy, moveTo, offsetFor, scanGeometry, ScanError, setChecking, Stopped } from './scanStore'
import { connectTurntable, getTurntable, turntableCommand, TurntableError } from './turntable'

// Turntable readings at which the yellow pair is looked for: a frame is about 21 nm wide, so
// these find it with the scale off by up to about 23 nm
const SEARCH = [578, 563, 593]
const GREEN = 546.07
const GREEN_TOL = 1.5 // nm, scatter of the stops
const DWELL_MS = 800
const GOOD_NM = 0.5 // smaller errors are the scatter of the drive itself: the scale stays as it is

// A command that firmware without a saved calibration refuses; false then
async function optional(cmd: string): Promise<boolean> {
  try {
    await turntableCommand(cmd)
    return true
  } catch (e) {
    if (e instanceof TurntableError && !e.message.startsWith('Tt_')) return false
    throw e
  }
}

async function look(): Promise<ArrayLike<number>> {
  const mean = (await expose(DWELL_MS)).mean()
  if (!mean) throw new ScanError('Sc_ErrNoFrames')
  return mean
}

// nm per pixel changes along the spectrum, by several % over 20 nm: the frame is looked at as if
// the scale was off by each of these amounts, and only a result close to the assumption counts
const ASSUMED = [0, -4, 4, -8, 8, -12, 12, -16, 16, -20, 20]
const NEAR = 2.5

function yellowOffset(cols: ArrayLike<number>, reading: number): number | null {
  const tile = (off: number): MosaicTile => scanTile(scanGeometry(), cols, reading + off)
  for (const off of ASSUMED) {
    const c = yellowPairOffset(tile(off))
    if (c === null || Math.abs(c) > NEAR) continue
    const fine = yellowPairOffset(tile(off + c))
    if (fine !== null) return off + c + fine
  }
  return null
}

type LampCheck = { found: false } | { found: true; error: number; fixed: boolean; saved: boolean }

async function checkOnLamp(): Promise<LampCheck> {
  for (const nm of SEARCH) {
    const first = await moveTo(nm, false)
    const yellow = yellowOffset(await look(), first.nm)
    if (yellow === null) continue
    const at = await moveTo(GREEN - yellow, false)
    const green = greenLineOffset(scanTile(scanGeometry(), await look(), at.nm + yellow), 0, GREEN_TOL)
    if (green === null) continue
    const offset = yellow + green / 2 // mean of the two sightings
    const error = offsetFor(at) - offset
    if (Math.abs(error) < GOOD_NM) return { found: true, error, fixed: false, saved: false }
    await turntableCommand(`C ${(at.nm + offset).toFixed(3)}`)
    return { found: true, error, fixed: true, saved: await optional('KS') }
  }
  return { found: false }
}

export async function restoreCalibration(): Promise<void> {
  if (!setChecking(true)) return
  showNotice(null)
  const keys: string[] = []
  const vars: Record<string, string> = {}
  let ok = true
  try {
    if (getTurntable().phase !== 'on') await connectTurntable()
    if (getTurntable().phase !== 'on') throw new TurntableError(getTurntable().error ?? 'Tt_ErrOff')
    keys.push((await optional('KR')) ? 'Cr_Restored' : 'Cr_OldFirmware')
    renewLiveAxis()
    let camera = true
    try {
      checkCamera()
    } catch {
      camera = false
    }
    if (!camera) keys.push('Cr_NoCamera')
    else {
      // The angle is not touched by the correction, so it leads back to the same place
      const home = await turntableCommand('?')
      try {
        const r = await checkOnLamp()
        if (r.found) {
          keys.push(!r.fixed ? 'Cr_LampOk' : r.saved ? 'Cr_LampFixed' : 'Cr_LampFixedOnly')
          vars.err = Math.abs(r.error).toFixed(2)
        } else keys.push('Cr_NoLamp')
        await moveBy(`G ${home.angle.toFixed(4)}`)
      } catch (e) {
        await turntableCommand('S').catch(() => undefined)
        throw e
      }
    }
  } catch (e) {
    if (e instanceof Stopped) keys.push('Cr_Stopped')
    else {
      ok = false
      if (keys.length) keys.push('Cr_CheckFailed')
      keys.push(e instanceof Error ? e.message : String(e))
    }
  } finally {
    setChecking(false)
  }
  showNotice({ kind: ok ? 'ok' : 'error', keys, vars })
}
