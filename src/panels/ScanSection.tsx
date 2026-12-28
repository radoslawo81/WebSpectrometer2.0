// Automatic scan with the motorized grating (part of the spectrum mosaic window, web-only)
import { useEffect, useMemo, useState } from 'react'
import { ToggleButton } from '../components/ToggleButton'
import { NumericBox } from '../components/NumericBox'
import { useT } from '../i18n'
import { useAppState } from '../app/store'
import { subscribeRawFrame } from '../app/engine'
import { useGrating } from '../app/gratingStore'
import { calibrateScan, DEFAULT_SCAN, exposureMs, scanGeometry, setScanConfig, startScan, stopScan, useScan } from '../app/scanStore'
import { configureTurntable, connectTurntable, disconnectTurntable, useTurntable } from '../app/turntable'
import { setLiveAxis, useLiveAxis } from '../app/liveAxis'
import { expectedFrames, planScan, scanOverlap } from '../core/scan'

const red = 'rgb(190,0,0)'
const green = 'rgb(0,110,0)'
const amber = 'rgb(170,100,0)'

const duration = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`)

// Time between camera frames, ms (null: not known yet). Measured, because short exposures are limited
// by the camera's readout; starts again when the exposure changes, as old intervals no longer hold.
function useFrameInterval(connected: boolean): number | null {
  const [interval, setFrameInterval] = useState<number | null>(null)
  useEffect(() => {
    setFrameInterval(null)
    if (!connected) return
    let exp = exposureMs()
    let last: number | null = null
    let skip = 0
    let recent: number[] = []
    let shown: number | null = null
    const show = (ms: number | null) => {
      if (ms === shown || (ms !== null && shown !== null && Math.abs(ms / shown - 1) < 0.05)) return
      shown = ms
      setFrameInterval(ms)
    }
    show(exp)
    return subscribeRawFrame(() => {
      const now = performance.now()
      const e = exposureMs()
      if (e !== exp) {
        exp = e
        recent = []
        skip = 2 // frames still taken with the old exposure
        show(e)
      }
      if (last !== null && skip-- <= 0) {
        recent = [...recent, now - last].slice(-9)
        const median = [...recent].sort((a, b) => a - b)[recent.length >> 1]
        if (recent.length >= 3) show(Math.max(median, e ?? 0))
      }
      last = now
    })
  }, [connected])
  return interval
}

export function ScanSection({ frames, scanned }: { frames: number; scanned: boolean }) {
  const t = useT()
  const { runtime } = useAppState()
  const tt = useTurntable()
  const scan = useScan()
  const liveAxis = useLiveAxis()
  const { fit, setup } = useGrating()
  const { from, to, step, dwell, focal } = scan.config
  const lampFit = scan.lampFit

  const plan = useMemo(() => {
    const geo = scanGeometry()
    const centres = planScan(geo, from, to, step)
    return { n: centres.length, overlap: scanOverlap(geo, centres, step) }
    // scanGeometry reads the grating model
  }, [from, to, step, focal, fit, setup])

  const camera = runtime.connected && runtime.fileMode === null
  const exp = exposureMs()
  const interval = useFrameInterval(camera)
  const collected = camera && interval ? expectedFrames(dwell * 1000, interval, exp) : null
  const st = tt.status
  // Move + settling + polling, then the dwell (at least one full exposure, plus the one in progress)
  const perFrame =
    1.2 + (st ? step / Math.max(1, Math.abs(st.nmPerDeg)) / Math.max(0.1, st.speed) : 0.5) + Math.max(dwell, exp !== null ? (1.5 * exp) / 1000 : 0)
  const start = () => {
    if (frames > 0 && !confirm(t('Sc_ReplaceConfirm').replace('{n}', String(frames)))) return
    void startScan()
  }

  const row = { gap: 6, alignItems: 'center', flexWrap: 'wrap' } as const
  const small = { fontSize: 11 } as const
  const progress = scan.total > 0 ? scan.index / scan.total : 0

  return (
    <fieldset style={{ border: '1px solid var(--border, #bbb)', padding: '4px 8px 8px', margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <legend style={{ fontWeight: 600 }}>{t('Sc_Title')}</legend>

      <div className="field-row" style={row}>
        <span>{t('Tt_Label')}</span>
        {(['wifi', 'usb'] as const).map((l) => (
          <ToggleButton key={l} active={tt.link === l} disabled={tt.phase !== 'off'} onClick={() => configureTurntable({ link: l })} title={t(`Tt_${l}Tip`)}>
            {l === 'wifi' ? 'Wi-Fi' : 'USB'}
          </ToggleButton>
        ))}
        {tt.link === 'wifi' && (
          <input
            type="text"
            value={tt.host}
            disabled={tt.phase !== 'off'}
            onChange={(e) => configureTurntable({ host: e.target.value })}
            style={{ width: 120 }}
            title={t('Tt_HostTip')}
          />
        )}
        {tt.phase === 'on' ? (
          <ToggleButton active disabled={scan.running || scan.checking} onClick={() => void disconnectTurntable()}>
            {t('Tt_Disconnect')}
          </ToggleButton>
        ) : (
          <ToggleButton disabled={tt.phase === 'connecting'} onClick={() => void connectTurntable()}>
            {t('Tt_Connect')}
          </ToggleButton>
        )}
        {st && (
          <span style={{ ...small, color: green }}>
            {st.nm.toFixed(2)} nm · {st.angle.toFixed(2)}°
          </span>
        )}
      </div>
      {tt.phase === 'connecting' && <div style={{ ...small, color: amber }}>{t(tt.link === 'wifi' ? 'Tt_WaitWifi' : 'Tt_WaitUsb')}</div>}
      <label style={{ display: 'flex', gap: 4, alignItems: 'center' }} title={t('Tt_FollowTip')}>
        <input type="checkbox" checked={liveAxis.on} disabled={scan.running || scan.checking} onChange={(e) => setLiveAxis(e.target.checked)} />
        {t('Tt_Follow')}
      </label>
      {liveAxis.lost && <div style={{ ...small, color: red }}>{t('Tt_FollowLost')}</div>}
      {tt.error && <div style={{ ...small, color: red }}>{t(tt.error)}</div>}

      <div className="field-row" style={{ ...row, ...(scan.running ? { opacity: 0.5, pointerEvents: 'none' } : {}) }}>
        <span title={t('Sc_RangeTip')}>{t('Sc_Range')}</span>
        <NumericBox noWheel value={from} min={200} max={1100} width={48} defaultValue={DEFAULT_SCAN.from} onChange={(v) => setScanConfig({ from: v })} />
        <span>–</span>
        <NumericBox noWheel value={to} min={200} max={1100} width={48} defaultValue={DEFAULT_SCAN.to} onChange={(v) => setScanConfig({ to: v })} />
        <span>nm</span>
        <span style={{ marginLeft: 8 }} title={t('Sc_StepTip')}>
          {t('Sc_Step')}
        </span>
        <NumericBox noWheel
          value={step}
          min={0.5}
          max={50}
          step={0.5}
          decimals={1}
          width={44}
          defaultValue={DEFAULT_SCAN.step}
          onChange={(v) => setScanConfig({ step: v })}
        />
        <span>nm</span>
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 8 }}>
          <span title={t('Sc_DwellTip')}>
            {t('Sc_Dwell')}
          </span>
          <NumericBox noWheel
            value={dwell}
            min={0.1}
            max={600}
            step={0.5}
            decimals={1}
            width={44}
            defaultValue={DEFAULT_SCAN.dwell}
            onChange={(v) => setScanConfig({ dwell: v })}
          />
          <span>s</span>
          {collected !== null && (
            <span style={small} title={t('Sc_CollectedTip')}>
              {t('Sc_Collected').replace('{n}', String(collected))}
            </span>
          )}
        </span>
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 8 }}>
          <span title={t('Sc_FocalTip')}>
            {t('Sc_Focal')}
          </span>
          <NumericBox noWheel value={scanGeometry().focal} min={10} max={2000} step={0.5} decimals={1} width={48} onChange={(v) => setScanConfig({ focal: v })} />
          <span>mm</span>
        </span>
      </div>

      {plan.n === 0 ? (
        <div style={{ ...small, color: red }}>{t('Sc_ErrPlan')}</div>
      ) : (
        <div style={small}>
          {t('Sc_Plan')
            .replace('{n}', String(plan.n))
            .replace('{o}', String(Math.max(0, Math.round(plan.overlap * 100))))
            .replace('{t}', duration(plan.n * perFrame))}
        </div>
      )}
      {plan.n > 1 && plan.overlap < 0.2 && <div style={{ ...small, color: amber }}>{t(plan.overlap < 0.05 ? 'Sc_WarnGaps' : 'Sc_WarnOverlap')}</div>}
      {exp !== null && exp > dwell * 1000 && (
        <div style={{ ...small, color: amber }}>{t('Sc_WarnExposure').replace('{e}', (exp / 1000).toFixed(1))}</div>
      )}

      <div className="field-row" style={row}>
        {scan.running ? (
          <ToggleButton active onClick={stopScan} style={{ minWidth: 110 }}>
            {t('Sc_Stop')}
          </ToggleButton>
        ) : (
          <ToggleButton onClick={start} disabled={tt.phase !== 'on' || !camera || plan.n === 0 || scan.checking} style={{ minWidth: 110, fontWeight: 600 }}>
            {t('Sc_Start')}
          </ToggleButton>
        )}
        {!scan.running && (tt.phase !== 'on' || !camera) && (
          <span style={{ ...small, color: 'var(--text-muted)' }}>{t(tt.phase !== 'on' ? 'Sc_NeedTurntable' : 'Sc_NeedCamera')}</span>
        )}
        {scan.running && (
          <>
            <progress value={progress} max={1} style={{ width: 140 }} />
            <span style={small}>
              {scan.phase === 'start'
                ? t('Sc_PhStart')
                : t(scan.phase === 'move' ? 'Sc_PhMove' : 'Sc_PhExpose')
                    .replace('{i}', String(Math.min(scan.index + 1, scan.total)))
                    .replace('{n}', String(scan.total))
                    .replace('{nm}', (scan.nm ?? 0).toFixed(1))
                    .replace('{f}', String(scan.frames))}
            </span>
          </>
        )}
        {scan.phase === 'done' && <span style={{ ...small, color: green }}>{t('Sc_Done').replace('{n}', String(scan.index))}</span>}
        {scan.phase === 'stopped' && (
          <span style={{ ...small, color: amber }}>{t('Sc_Stopped').replace('{i}', String(scan.index)).replace('{n}', String(scan.total))}</span>
        )}
      </div>
      {scan.phase === 'error' && scan.error && (
        <div style={{ ...small, color: red }}>
          {t(scan.error)} {scan.index > 0 && t('Sc_Kept').replace('{n}', String(scan.index))}
        </div>
      )}
      {scan.clipped.length > 0 && (
        <div style={{ ...small, color: amber }}>{t('Sc_Clipped').replace('{l}', scan.clipped.map((c) => c.toFixed(0)).join(', '))}</div>
      )}
      {scanned && !scan.running && (
        <div className="field-row" style={row}>
          <ToggleButton onClick={() => calibrateScan()} title={t('Sc_FitTip')}>
            {t('Sc_Fit')}
          </ToggleButton>
          {lampFit === 'none' && <span style={{ ...small, color: red }}>{t('Sc_FitNone')}</span>}
          {lampFit !== null && lampFit !== 'none' && (
            <span style={{ ...small, color: green }}>
              {t('Sc_FitDone').replace('{l}', String(lampFit.lines)).replace('{n}', String(lampFit.frames))}
            </span>
          )}
        </div>
      )}
      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('Sc_Note')}</div>
    </fieldset>
  )
}
