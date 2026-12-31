// "Park" button (web-only): before the power is switched off, turn the grating to the nearest place
// where the motor stays when the power comes back. The driver always starts at the same point of its
// microstep cycle and pulls the motor there, up to 1.8° away from where it stood (some 15 nm).
import { showNotice } from './notice'
import { checkStop, moveBy, setChecking, Stopped } from './scanStore'
import { connectTurntable, getTurntable, turntableCommand, TurntableError } from './turntable'

const STORE_MS = 6000 // the turntable writes its position to memory 1.5 s after the move

export async function parkTurntable(): Promise<void> {
  if (!setChecking(true, true)) return
  showNotice(null)
  try {
    if (getTurntable().phase !== 'on') await connectTurntable()
    if (getTurntable().phase !== 'on') throw new TurntableError(getTurntable().error ?? 'Tt_ErrOff')
    const { parkPhase } = await turntableCommand('?')
    if (parkPhase === undefined) throw new TurntableError('Pk_OldFirmware')
    if (parkPhase < 0) throw new TurntableError('Pk_Learn')
    let s = await moveBy('PK')
    checkStop()
    for (const end = performance.now() + STORE_MS; !s.parked; s = await turntableCommand('?')) {
      if (performance.now() > end) throw new TurntableError('Pk_Failed')
      checkStop()
      await new Promise((r) => setTimeout(r, 200))
    }
    showNotice({ kind: 'ok', keys: ['Pk_Done'], vars: {} })
  } catch (e) {
    if (e instanceof Stopped) showNotice({ kind: 'ok', keys: ['Pk_Stopped'], vars: {} })
    else showNotice({ kind: 'error', keys: [e instanceof Error ? e.message : String(e)], vars: {} })
  } finally {
    setChecking(false)
  }
}
