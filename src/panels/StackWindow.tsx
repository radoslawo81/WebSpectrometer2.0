// Frame stacking window (web-only): sum or average N camera frames, with an optional dark frame,
// to get past the camera's maximum exposure for weak signals
import { useEffect, useRef, useState } from 'react'
import { FloatingWindow } from '../components/FloatingWindow'
import { ToggleButton } from '../components/ToggleButton'
import { NumericBox } from '../components/NumericBox'
import { useT } from '../i18n'
import { EXPO_STEPS, expoToPos, formatExposure100us, posToExpo } from '../components/exposureScale'
import { camera, loadDataIntoPipeline, pipeline, subscribeRawFrame } from '../app/engine'
import { getState, setRuntime, useAppState } from '../app/store'
import { visibleWindowBounds } from '../core/pipeline'
import {
  addFrame,
  createAccumulator,
  finishDark,
  finishStack,
  toOutputSamples,
  SAT_PIXELS,
  type DarkFrame,
  type StackAccumulator,
  type StackMode,
} from '../core/stack'
import { downloadText } from '../core/files'
import { useWindowPos } from './useWindowPos'

type Phase = 'idle' | 'dark' | 'stack'

interface StackResult {
  nms: number[]
  values: number[]
  frames: number
  satFrames: number
  satNm: number | null // wavelength of the most clipped sample, null if none
  dark: boolean
  mode: StackMode
}

// Output sample index → nm, and the most saturated output sample (through the calibration LUT)
function worstSaturationNm(satMax: Uint16Array): number | null {
  const lut = pipeline.binLut
  const n = lut.length
  let best = 0
  let bi = -1
  for (let i = 0; i < n; i++) {
    const c = satMax[lut[i]] ?? 0
    if (c >= SAT_PIXELS && c > best) {
      best = c
      bi = i
    }
  }
  return bi < 0 ? null : pipeline.nmMin + ((pipeline.nmMax - pipeline.nmMin) * bi) / n
}

function visibleCols(width: number) {
  const s = getState().settings
  return visibleWindowBounds(width, s.StartX, s.EndX)
}

interface Range {
  min: number
  max: number
  step: number
}

// Exposure and gain from the camera track (Image Capture spec: exposureTime in 100 µs units)
interface ExposureInfo {
  manual: boolean
  ms: number | null
  canManual: boolean
  exp: Range | null // exposureTime range (100 µs units)
  expRaw: number | null
  gain: Range | null
  gainVal: number | null
  connected: boolean
}

function isRange(v: unknown): v is Range {
  return !!v && typeof v === 'object' && 'min' in v && 'max' in v
}

function exposureInfo(): ExposureInfo {
  const track = camera.track
  const ts = (track?.getSettings?.() ?? {}) as Record<string, unknown>
  const caps = (track?.getCapabilities?.() ?? {}) as Record<string, unknown>
  const mode = ts.exposureMode
  const et = typeof ts.exposureTime === 'number' ? ts.exposureTime : null
  const modes = Array.isArray(caps.exposureMode) ? (caps.exposureMode as string[]) : []
  return {
    manual: mode === undefined ? true : mode === 'manual',
    ms: et !== null ? et / 10 : null,
    canManual: modes.includes('manual'),
    exp: isRange(caps.exposureTime) ? caps.exposureTime : null,
    expRaw: et,
    gain: isRange(caps.gain) ? caps.gain : null,
    gainVal: typeof ts.gain === 'number' ? ts.gain : null,
    connected: !!track,
  }
}

function applyCam(c: MediaTrackConstraintSet): Promise<void> {
  return camera.track?.applyConstraints({ advanced: [c] }).catch(() => undefined) ?? Promise.resolve()
}

export function StackWindow({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { runtime } = useAppState()
  const [pos, onMove] = useWindowPos('stack', { x: 400, y: 140 })
  const [frames, setFrames] = useState(16)
  const [mode, setMode] = useState<StackMode>('sum')
  const [useDark, setUseDark] = useState(true)
  const [phase, setPhase] = useState<Phase>('idle')
  const [progress, setProgress] = useState({ done: 0, sat: 0 })
  const [dark, setDark] = useState<DarkFrame | null>(null)
  const [res, setRes] = useState<StackResult | string | null>(null)
  const [live, setLive] = useState<{ clipped: boolean; nm: number | null }>({ clipped: false, nm: null })
  const [expo, setExpo] = useState(exposureInfo)

  const accRef = useRef<StackAccumulator | null>(null)
  const phaseRef = useRef<Phase>('idle')
  const optsRef = useRef({ frames, mode, useDark, dark })
  optsRef.current = { frames, mode, useDark, dark }

  const finish = () => {
    const acc = accRef.current
    const ph = phaseRef.current
    phaseRef.current = 'idle'
    accRef.current = null
    setPhase('idle')
    if (!acc || acc.frames === 0) return
    if (ph === 'dark') {
      setDark(finishDark(acc))
      return
    }
    const o = optsRef.current
    const d = o.useDark ? o.dark : null
    const cols = finishStack(acc, d, o.mode)
    if (typeof cols === 'string') {
      setRes(cols)
      return
    }
    const values = toOutputSamples(cols, pipeline.binLut, pipeline.coeffLut)
    const n = values.length
    const nms = values.map((_, i) => pipeline.nmMin + ((pipeline.nmMax - pipeline.nmMin) * i) / n)
    setRes({
      nms,
      values,
      frames: acc.frames,
      satFrames: acc.satFrames,
      satNm: worstSaturationNm(acc.satMax),
      dark: !!d,
      mode: o.mode,
    })
  }

  useEffect(() => {
    let tick = 0
    return subscribeRawFrame((frame) => {
      // Live clipping indicator (whole visible window, this frame)
      const { x0, len } = visibleCols(frame.width)
      let worst = 0
      let wi = -1
      for (let i = x0; i < x0 + len; i++) {
        const c = frame.clipped[i]
        if (c >= SAT_PIXELS && c > worst) {
          worst = c
          wi = i
        }
      }
      let nm: number | null = null
      if (wi >= 0) {
        const lut = pipeline.binLut
        for (let i = 0; i < lut.length; i++) {
          if (lut[i] >= wi) {
            nm = pipeline.nmMin + ((pipeline.nmMax - pipeline.nmMin) * i) / lut.length
            break
          }
        }
      }
      setLive((p) => (p.clipped === wi >= 0 && p.nm === nm ? p : { clipped: wi >= 0, nm }))
      if (++tick % 10 === 0) setExpo(exposureInfo())

      const acc = accRef.current
      if (phaseRef.current === 'idle' || !acc) return
      if (acc.width !== frame.width) {
        // Camera resolution changed mid-capture: abandon
        accRef.current = null
        phaseRef.current = 'idle'
        setPhase('idle')
        setRes('St_ErrDark')
        return
      }
      addFrame(acc, frame.samples, frame.clipped, x0, len)
      setProgress({ done: acc.frames, sat: acc.satFrames })
      if (acc.frames >= optsRef.current.frames) finish()
    })
    // finish only reads refs and state setters, so subscribing once is enough
  }, [])

  const start = (ph: Phase) => {
    if (!runtime.connected || runtime.fileMode !== null) return
    accRef.current = createAccumulator(pipeline.numSamples)
    phaseRef.current = ph
    setPhase(ph)
    setProgress({ done: 0, sat: 0 })
    if (ph === 'stack') setRes(null)
  }
  const stop = () => finish()

  const ok = res && typeof res !== 'string' ? res : null
  const canRun = runtime.connected && runtime.fileMode === null && getState().settings.SensorType === 'WebCam'
  const darkMismatch = dark && dark.mean.length !== pipeline.numSamples

  const show = () => {
    if (!ok) return
    loadDataIntoPipeline(ok.nms, ok.values)
    setRuntime({ fileMode: t('St_FileMode').replace('{n}', String(ok.frames)), fileMeta: [] })
  }
  const save = () => {
    if (!ok) return
    const header = `# Stack: ${ok.frames} frames, ${ok.mode}, dark ${ok.dark ? 'subtracted' : 'not subtracted'}${
      expo.ms ? `, exposure ${expo.ms} ms` : ''
    }, saturated frames ${ok.satFrames}\n`
    downloadText(
      `stack_${ok.frames}x_${ok.mode}.csv`,
      `${header}Nanometers;Intensity\n${ok.values.map((v, i) => `${ok.nms[i].toFixed(2)};${v.toFixed(1)}`).join('\n')}\n`,
    )
  }

  const setCam = (c: Record<string, unknown>) => void applyCam(c as MediaTrackConstraintSet).then(() => setExpo(exposureInfo()))
  const setManual = (on: boolean) => setCam({ exposureMode: on ? 'manual' : 'continuous' })
  const setExposure = (raw: number) => setCam(expo.manual ? { exposureTime: raw } : { exposureMode: 'manual', exposureTime: raw })

  const totalS = expo.ms ? (expo.ms * frames) / 1000 : null
  const red = 'rgb(190,0,0)'
  const green = 'rgb(0,110,0)'

  return (
    <FloatingWindow title={t('St_Title')} x={pos.x} y={pos.y} width={440} onMove={onMove} onClose={onClose} className="compare-window">
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t('St_Intro')}</div>

        <div className="field-row" style={{ gap: 6, alignItems: 'center' }}>
          <span>{t('St_Frames')}</span>
          <NumericBox value={frames} min={2} max={1000} defaultValue={16} width={52} onChange={(v) => setFrames(Math.round(v))} />
          <ToggleButton active={mode === 'sum'} onClick={() => setMode('sum')} title={t('St_SumTip')}>
            {t('St_Sum')}
          </ToggleButton>
          <ToggleButton active={mode === 'mean'} onClick={() => setMode('mean')} title={t('St_MeanTip')}>
            {t('St_Mean')}
          </ToggleButton>
        </div>

        <div style={{ fontSize: 11 }}>
          {!canRun && <div style={{ color: red }}>{t('St_NeedCamera')}</div>}
          {canRun && !expo.manual && <div style={{ color: red }}>{t('St_AutoExposure')}</div>}
          {canRun && !expo.exp && !expo.canManual && <div style={{ color: red }}>{t('St_NoControls')}</div>}
          {canRun && expo.ms !== null && (
            <div>
              {t('St_Exposure')
                .replace('{ms}', expo.ms.toFixed(expo.ms < 10 ? 2 : 0))
                .replace('{n}', String(frames))
                .replace('{s}', totalS !== null ? totalS.toFixed(totalS < 10 ? 1 : 0) : '?')}
            </div>
          )}
          {canRun && (
            <div style={{ color: live.clipped ? red : green }}>
              {live.clipped
                ? t('St_LiveClipped').replace('{nm}', live.nm !== null ? live.nm.toFixed(1) : '?')
                : t('St_LiveOk')}
            </div>
          )}
          <div style={{ color: 'var(--text-muted)' }}>{t('St_Gain').replace('{g}', Math.sqrt(frames).toFixed(1))}</div>
        </div>

        {canRun && (expo.exp || expo.canManual || expo.gain) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, borderTop: '1px solid var(--border, #ccc)', paddingTop: 4 }}>
            {expo.canManual && (
              <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="checkbox" checked={expo.manual} onChange={(e) => setManual(e.target.checked)} />
                {t('St_ManualExposure')}
              </label>
            )}
            {expo.exp && (
              <div className="field-row" style={{ gap: 6, alignItems: 'center' }}>
                <span style={{ width: 70 }}>{t('St_ExpLabel')}</span>
                <input
                  type="range"
                  style={{ flex: 1 }}
                  min={0}
                  max={EXPO_STEPS}
                  step={1}
                  value={expoToPos(expo.expRaw ?? expo.exp.min, expo.exp.min, expo.exp.max)}
                  onChange={(e) =>
                    expo.exp && setExposure(posToExpo(Number(e.target.value), expo.exp.min, expo.exp.max, expo.exp.step))
                  }
                />
                <span style={{ width: 70, textAlign: 'right' }}>{expo.expRaw !== null ? formatExposure100us(expo.expRaw) : '?'}</span>
                <ToggleButton onClick={() => expo.exp && setExposure(expo.exp.max)} title={t('St_ExpMaxTip')}>
                  {t('St_ExpMax')}
                </ToggleButton>
              </div>
            )}
            {expo.gain && (
              <div className="field-row" style={{ gap: 6, alignItems: 'center' }}>
                <span style={{ width: 70 }}>{t('St_GainLabel')}</span>
                <input
                  type="range"
                  style={{ flex: 1 }}
                  min={expo.gain.min}
                  max={expo.gain.max}
                  step={expo.gain.step || 1}
                  value={expo.gainVal ?? expo.gain.min}
                  onChange={(e) => setCam({ gain: Number(e.target.value) })}
                />
                <span style={{ width: 70, textAlign: 'right' }}>{expo.gainVal ?? '?'}</span>
                <span style={{ width: 38 }} />
              </div>
            )}
          </div>
        )}

        <div className="field-row" style={{ gap: 6 }}>
          <ToggleButton
            active={phase === 'dark' || (!!dark && !darkMismatch)}
            disabled={!canRun || phase === 'stack'}
            onClick={() => (phase === 'dark' ? stop() : start('dark'))}
            style={{ flex: 1 }}
            title={t('St_DarkTip')}
          >
            1. {phase === 'dark' ? `${t('St_Stop')} (${progress.done}/${frames})` : t('St_Dark')}
          </ToggleButton>
          <ToggleButton active={useDark} onClick={() => setUseDark(!useDark)} title={t('St_UseDarkTip')}>
            {t('St_UseDark')}
          </ToggleButton>
          {dark && (
            <ToggleButton onClick={() => setDark(null)} disabled={phase !== 'idle'}>
              {t('St_ClearDark')}
            </ToggleButton>
          )}
        </div>
        {dark && (
          <div style={{ fontSize: 11, color: darkMismatch ? red : undefined }}>
            {darkMismatch
              ? t('St_ErrDark')
              : t('St_DarkState')
                  .replace('{n}', String(dark.frames))
                  .replace('{s}', Number.isFinite(dark.noise) ? dark.noise.toFixed(2) : '?')}
          </div>
        )}
        {dark && !darkMismatch && Number.isFinite(dark.noise) && dark.noise < 0.3 && (
          <div style={{ fontSize: 11, color: red }}>{t('St_LowNoise')}</div>
        )}

        <div className="field-row" style={{ gap: 6 }}>
          <ToggleButton
            active={phase === 'stack'}
            disabled={!canRun || phase === 'dark'}
            onClick={() => (phase === 'stack' ? stop() : start('stack'))}
            style={{ flex: 1 }}
          >
            2. {phase === 'stack' ? `${t('St_Stop')} (${progress.done}/${frames})` : t('St_Start')}
          </ToggleButton>
        </div>
        {phase === 'stack' && progress.sat > 0 && (
          <div style={{ fontSize: 11, color: red }}>{t('St_SatProgress').replace('{n}', String(progress.sat))}</div>
        )}

        {typeof res === 'string' && <div style={{ color: red, fontSize: 11 }}>{t(res)}</div>}
        {ok && (
          <>
            <div style={{ fontSize: 11 }}>
              {t('St_Result')
                .replace('{n}', String(ok.frames))
                .replace('{m}', t(ok.mode === 'sum' ? 'St_Sum' : 'St_Mean'))
                .replace('{d}', t(ok.dark ? 'St_DarkYes' : 'St_DarkNo'))}
            </div>
            <div style={{ fontSize: 11, color: ok.satFrames ? red : green }}>
              {ok.satFrames
                ? t('St_SatResult')
                    .replace('{s}', String(ok.satFrames))
                    .replace('{n}', String(ok.frames))
                    .replace('{nm}', ok.satNm !== null ? ok.satNm.toFixed(1) : '?')
                : t('St_SatNone')}
            </div>
            <div className="field-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
              <ToggleButton onClick={save}>{t('St_Save')}</ToggleButton>
              <ToggleButton onClick={show}>{t('St_Show')}</ToggleButton>
            </div>
          </>
        )}
        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('St_Hint')}</div>
      </div>
    </FloatingWindow>
  )
}
