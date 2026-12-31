// Motorized grating on the main screen (web-only): connection, position, turning by hand, calibration
// and parking. Shown once a turntable has been set up in this browser; Tools menu hides it.
import { useState } from 'react'
import { ToggleButton } from '../components/ToggleButton'
import { useT } from '../i18n'
import { setSettings, useAppState } from '../app/store'
import { restoreCalibration } from '../app/calRestore'
import { cancelBridgeStart, startBridge, thisOs, useBridgeStarting, type BridgeOs } from '../app/bridgeStart'
import { parkTurntable } from '../app/park'
import { stopTurning, turnBy, turnToAngle, turnToNm } from '../app/drive'
import { setLiveAxis, useLiveAxis } from '../app/liveAxis'
import { stopScan, trueNm, useScan } from '../app/scanStore'
import { useTurntable } from '../app/turntable'
import { TurntableLink } from './TurntableLink'

const STEPS = [-1, -0.1, -0.02, 0.02, 0.1, 1] // degrees, as on the turntable's own page

export function useTurntablePanelVisible(): boolean {
  const { settings } = useAppState()
  return useTurntable().known && settings.TurntableVisible
}

// Calibration and parking buttons: here, or in the toolbar while the panel is hidden
export function TurntableActions() {
  const t = useT()
  const scan = useScan()
  return (
    <>
      <ToggleButton
        active={scan.checking && !scan.parking}
        disabled={scan.running || scan.parking}
        title={t('Cr_Tip')}
        onClick={() => (scan.checking ? stopScan() : void restoreCalibration())}
      >
        {t(scan.checking && !scan.parking ? 'Cr_Busy' : 'Cr_Button')}
      </ToggleButton>
      <ToggleButton active={scan.parking} disabled={scan.running || scan.checking} title={t('Pk_Tip')} onClick={() => void parkTurntable()}>
        {t(scan.parking ? 'Pk_Busy' : 'Pk_Button')}
      </ToggleButton>
    </>
  )
}

// Start the Player One (Neptune) bridge on this computer; the button of the other system is greyed out
function BridgeButtons() {
  const t = useT()
  const starting = useBridgeStarting()
  const os = thisOs()
  const button = (b: BridgeOs, label: string) => (
    <ToggleButton
      active={starting && os === b}
      disabled={os !== b}
      title={t(os === b ? 'Br_Tip' : 'Br_OtherOs')}
      onClick={() => (starting ? cancelBridgeStart() : void startBridge(b))}
    >
      {starting && os === b ? t('Br_Starting') : label}
    </ToggleButton>
  )
  return (
    <>
      {button('windows', 'Bridge Windows')}
      {button('mac', 'Bridge macOS')}
    </>
  )
}

function GoTo({ unit, tip, disabled, onGo }: { unit: string; tip: string; disabled: boolean; onGo: (v: number) => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const value = text.trim() === '' ? NaN : Number(text.trim().replace(',', '.'))
  const go = () => {
    if (!disabled && Number.isFinite(value)) onGo(value)
  }
  return (
    <span style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }} title={tip}>
      <input
        type="text"
        inputMode="decimal"
        onFocus={(e) => e.target.select()}
        className="text-box"
        aria-label={tip}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && go()}
        style={{ width: 50, textAlign: 'right' }}
      />
      <span>{unit}</span>
      <ToggleButton disabled={disabled || !Number.isFinite(value)} onClick={go}>
        {t('Tp_Go')}
      </ToggleButton>
    </span>
  )
}

export function TurntablePanel() {
  const t = useT()
  const { settings } = useAppState()
  const tt = useTurntable()
  const scan = useScan()
  const liveAxis = useLiveAxis()
  const st = tt.status
  const on = tt.phase === 'on' && st !== null
  const busy = scan.running || scan.checking
  const locked = !on || busy

  const message =
    tt.phase === 'connecting'
      ? { text: t(tt.link === 'wifi' ? 'Tt_WaitWifi' : 'Tt_WaitUsb'), color: 'rgb(170,100,0)' }
      : tt.error
        ? { text: t(tt.error), color: 'rgb(190,0,0)' }
        : liveAxis.lost
          ? { text: t('Tt_FollowLost'), color: 'rgb(190,0,0)' }
          : null

  return (
    <div className="group-box turntable-panel">
      <div className="turntable-row">
        <span className="turntable-title">{t('Tp_Title')}</span>
        <TurntableLink />
        <span className="turntable-value" style={{ minWidth: 72 }} title={st ? t('Tp_NmTip').replace('{nm}', st.nm.toFixed(2)) : undefined}>
          {st ? trueNm(st).toFixed(2) : '—'} <small>nm</small>
        </span>
        <span className="turntable-value" style={{ minWidth: 54 }}>
          {st ? st.angle.toFixed(2) : '—'}°
        </span>
        <span style={{ minWidth: 64, color: st?.moving ? 'rgb(170,100,0)' : 'var(--text-muted)' }}>
          {st && t(st.moving ? 'Tp_Moving' : st.parked ? 'Tp_Parked' : 'Tp_Rest')}
        </span>
        <label style={{ display: 'flex', gap: 3, alignItems: 'center' }} title={t('Tt_FollowTip')}>
          <input type="checkbox" checked={liveAxis.on} disabled={busy} onChange={(e) => setLiveAxis(e.target.checked)} />
          {t('Tt_Follow')}
        </label>
        {message && (
          <span className="turntable-message" style={{ color: message.color }} title={message.text}>
            {message.text}
          </span>
        )}
      </div>
      <div className="turntable-row">
        {STEPS.map((d) => (
          <ToggleButton
            key={d}
            disabled={locked}
            title={st ? `≈ ${(d * st.nmPerDeg).toFixed(2)} nm` : undefined}
            onClick={() => void turnBy(d)}
          >
            {`${d > 0 ? '+' : '−'}${Math.abs(d)}°`}
          </ToggleButton>
        ))}
        <button type="button" className="toggle-btn turntable-stop" disabled={!on} title={t('Tp_StopTip')} onClick={() => void stopTurning()}>
          STOP
        </button>
        <span style={{ marginLeft: 6 }}>{t('Tp_GoTo')}</span>
        <GoTo unit="nm" tip={t('Tp_GoNmTip')} disabled={locked} onGo={(v) => void turnToNm(v)} />
        <GoTo unit="°" tip={t('Tp_GoDegTip')} disabled={locked} onGo={(v) => void turnToAngle(v)} />
        <span style={{ flex: 1 }} />
        <ToggleButton active={settings.MosaicVisible} title={t('Tp_ScanTip')} onClick={() => setSettings({ MosaicVisible: !settings.MosaicVisible })}>
          {t('Tp_Scan')}
        </ToggleButton>
        <TurntableActions />
        <BridgeButtons />
      </div>
    </div>
  )
}
