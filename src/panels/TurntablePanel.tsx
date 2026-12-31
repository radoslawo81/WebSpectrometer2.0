// Motorized grating on the main screen (web-only): connection, position, turning by hand, calibration
// and parking. Shown once a turntable has been set up in this browser; Tools menu hides it.
import { useState } from 'react'
import { ToggleButton } from '../components/ToggleButton'
import { useT } from '../i18n'
import { setSettings, useAppState } from '../app/store'
import { restoreCalibration } from '../app/calRestore'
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

function GoTo({ unit, tip, disabled, onGo }: { unit: string; tip: string; disabled: boolean; onGo: (v: number) => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const value = text.trim() === '' ? NaN : Number(text.trim().replace(',', '.'))
  const go = () => {
    if (!disabled && Number.isFinite(value)) onGo(value)
  }
  return (
    <span style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }} title={tip}>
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
        style={{ width: 62, textAlign: 'right' }}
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

  const row = { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } as const
  const big = { fontSize: 18, fontWeight: 'bold', whiteSpace: 'nowrap' } as const

  return (
    <div className="group-box turntable-panel">
      <div className="group-box-title">{t('Tp_Title')}</div>
      {message && (
        <div className="turntable-message" style={{ color: message.color }} title={message.text}>
          {message.text}
        </div>
      )}
      <div style={row}>
        <TurntableLink />
        <span style={{ ...big, minWidth: 96, marginLeft: 10 }} title={st ? t('Tp_NmTip').replace('{nm}', st.nm.toFixed(2)) : undefined}>
          {st ? trueNm(st).toFixed(2) : '—'} <span style={{ fontSize: 11, fontWeight: 'normal' }}>nm</span>
        </span>
        <span style={{ ...big, minWidth: 72 }}>{st ? st.angle.toFixed(2) : '—'}°</span>
        <span style={{ minWidth: 74, color: st?.moving ? 'rgb(170,100,0)' : 'var(--text-muted)' }}>
          {st && t(st.moving ? 'Tp_Moving' : st.parked ? 'Tp_Parked' : 'Tp_Rest')}
        </span>
        <label style={{ display: 'flex', gap: 4, alignItems: 'center' }} title={t('Tt_FollowTip')}>
          <input type="checkbox" checked={liveAxis.on} disabled={busy} onChange={(e) => setLiveAxis(e.target.checked)} />
          {t('Tt_Follow')}
        </label>
      </div>
      <div style={{ ...row, marginTop: 6 }}>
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
        <span style={{ marginLeft: 10 }}>{t('Tp_GoTo')}</span>
        <GoTo unit="nm" tip={t('Tp_GoNmTip')} disabled={locked} onGo={(v) => void turnToNm(v)} />
        <GoTo unit="°" tip={t('Tp_GoDegTip')} disabled={locked} onGo={(v) => void turnToAngle(v)} />
        <span style={{ flex: 1 }} />
        <ToggleButton active={settings.MosaicVisible} title={t('Tp_ScanTip')} onClick={() => setSettings({ MosaicVisible: !settings.MosaicVisible })}>
          {t('Tp_Scan')}
        </ToggleButton>
        <TurntableActions />
      </div>
    </div>
  )
}
