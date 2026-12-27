// Line tilt window (web-only): live angle of the spectral lines from the vertical, for mechanical alignment
import { useEffect, useRef, useState } from 'react'
import { FloatingWindow } from '../components/FloatingWindow'
import { MiniChart } from '../components/MiniChart'
import { useT } from '../i18n'
import { subscribeRawFrame } from '../app/engine'
import { useAppState } from '../app/store'
import type { FrameResult } from '../camera/capture'
import { binToNm } from '../core/calibration'
import { measureTilt, type StripImage, type TiltError, type TiltLine, type TiltResult } from '../core/lineTilt'
import { useWindowPos } from './useWindowPos'

const PERIOD_MS = 250 // at most 4 measurements per second
const MEAN_COUNT = 4 // readings averaged for the big number…
const MEAN_MS = 1500 // …but none older than this
const HISTORY_S = 60
const ZOOM_W = 170
const ZOOM_H = 150

const GREEN = 'rgb(0,120,0)'
const ORANGE = 'rgb(190,110,0)'
const RED = 'rgb(190,0,0)'

interface Sample {
  t: number
  angle: number
}

function stripOf(f: FrameResult): StripImage {
  const { width, height, data } = f.roiImage
  if (f.raw16) {
    const { pixels, flipped } = f.raw16
    return { width, height, at: flipped ? (x, y) => pixels[y * width + width - 1 - x] : (x, y) => pixels[y * width + x] }
  }
  return {
    width,
    height,
    at: (x, y) => {
      const p = (y * width + x) * 4
      return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
    },
  }
}

const strongest = (r: TiltResult): TiltLine => r.lines.reduce((a, b) => (b.strength > a.strength ? b : a))

// The strongest line enlarged: a few dozen columns over the full height of the strip
function drawZoom(canvas: HTMLCanvasElement, img: StripImage, line: TiltLine): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const half = Math.ceil(Math.max(10, line.width * 3, Math.abs(line.shift) * 0.75))
  const cols = 2 * half + 1
  const x0 = Math.round(line.x) - half
  const value = (x: number, y: number) => (x < 0 || x >= img.width ? 0 : img.at(x, y))
  let lo = Infinity
  let hi = 0
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < cols; x++) {
      const v = value(x0 + x, y)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
  }
  const src = document.createElement('canvas')
  src.width = cols
  src.height = img.height
  const sctx = src.getContext('2d')
  if (!sctx) return
  const out = sctx.createImageData(cols, img.height)
  for (let y = 0, p = 0; y < img.height; y++) {
    for (let x = 0; x < cols; x++, p += 4) {
      const g = (255 * (value(x0 + x, y) - lo)) / (hi - lo || 1)
      out.data[p] = out.data[p + 1] = out.data[p + 2] = g
      out.data[p + 3] = 255
    }
  }
  sctx.putImageData(out, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  const X = (x: number) => ((x - x0 + 0.5) / cols) * canvas.width
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 4])
  ctx.strokeStyle = 'rgb(90,200,255)'
  ctx.beginPath()
  ctx.moveTo(X(line.x), 0)
  ctx.lineTo(X(line.x), canvas.height)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.strokeStyle = 'rgb(255,60,60)'
  ctx.beginPath()
  ctx.moveTo(X(line.x + line.shift / 2), 0)
  ctx.lineTo(X(line.x - line.shift / 2), canvas.height)
  ctx.stroke()
}

const signed = (v: number, digits: number) => {
  const s = Math.abs(v).toFixed(digits)
  return Number(s) === 0 ? s : `${v > 0 ? '+' : '−'}${s}`
}

export function TiltWindow({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { settings, runtime, calibration } = useAppState()
  const [pos, onMove] = useWindowPos('tilt', { x: 420, y: 120 })
  const [result, setResult] = useState<TiltResult | TiltError | null>(null)
  const [history, setHistory] = useState<Sample[]>([])
  const zoomRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    let last = -Infinity
    return subscribeRawFrame((frame) => {
      const now = performance.now()
      if (now - last < PERIOD_MS) return
      last = now
      const img = stripOf(frame)
      const r = measureTilt(img)
      setResult(r)
      if (typeof r === 'string') return
      setHistory((h) => [...h.filter((s) => now - s.t < HISTORY_S * 1000), { t: now, angle: r.angle }])
      if (zoomRef.current) drawZoom(zoomRef.current, img, strongest(r))
    })
  }, [])

  // Readings from before a disconnect must not be shown as live
  useEffect(() => {
    if (!runtime.connected) {
      setResult(null)
      setHistory([])
    }
  }, [runtime.connected])

  const ok = result && typeof result !== 'string' ? result : null
  const message =
    settings.SensorType !== 'WebCam'
      ? t('Ti_Serial')
      : !runtime.connected
        ? t('Ti_NoCamera')
        : result === 'low'
          ? t('Ti_ErrLow')
          : result === 'none'
            ? t('Ti_ErrNone')
            : ''

  const newest = history.length ? history[history.length - 1].t : 0
  const recent = history.slice(-MEAN_COUNT).filter((s) => newest - s.t < MEAN_MS)
  const angle = recent.length ? recent.reduce((s, r) => s + r.angle, 0) / recent.length : 0
  const color = !ok ? undefined : ok.broadening < 0.03 ? GREEN : ok.broadening < 0.1 ? ORANGE : RED
  const text = signed(angle, 2)
  const direction = Number(Math.abs(angle).toFixed(2)) === 0 ? t('Ti_Vertical') : angle > 0 ? t('Ti_Right') : t('Ti_Left')
  const nm = (l: TiltLine) => binToNm(calibration, l.x).toFixed(1)
  // Vertical is always visible on the chart
  const range = Math.max(0.2, ...history.map((s) => Math.abs(s.angle))) * 1.05

  return (
    <FloatingWindow title={t('Ti_Title')} x={pos.x} y={pos.y} width={400} onMove={onMove} onClose={onClose} className="compare-window">
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
        {message && <div style={{ color: result ? RED : 'var(--text-muted)' }}>{message}</div>}
        <div style={{ display: ok ? 'flex' : 'none', gap: 10 }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4 }}>
            <div data-testid="tilt-angle" style={{ fontSize: 46, lineHeight: 1, fontWeight: 700, color, fontVariantNumeric: 'tabular-nums' }}>
              {text}°
            </div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{direction}</div>
            {ok && (
              <>
                <div>{t('Ti_Shift').replace('{px}', Math.abs(ok.shift).toFixed(1)).replace('{rows}', String(ok.rows))}</div>
                <div style={{ color }}>
                  {ok.broadening < 0.005 ? t('Ti_BroadNone') : t('Ti_Broad').replace('{p}', (ok.broadening * 100).toFixed(0))}
                </div>
              </>
            )}
          </div>
          <canvas ref={zoomRef} width={ZOOM_W} height={ZOOM_H} style={{ border: '1px solid var(--border)', borderRadius: 4 }} />
        </div>
        {ok && (
          <>
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('Ti_Zoom').replace('{nm}', nm(strongest(ok)))}</div>
            <MiniChart
              width={382}
              height={110}
              xMin={-HISTORY_S}
              xMax={0}
              yMin={-range}
              yMax={range}
              yFormat={(y) => y.toFixed(range < 1 ? 2 : 1)}
              yLabel={t('Ti_History').replace('{s}', String(HISTORY_S))}
              series={[
                { points: [[-HISTORY_S, 0], [0, 0]], color: 'rgb(120,120,120)', width: 1, dash: '4 3' },
                { points: history.map((s) => [(s.t - newest) / 1000, s.angle]), color: 'rgb(200,40,40)' },
              ]}
            />
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr>
                  <th>{t('Ti_ColLine')}</th>
                  <th>{t('Ti_ColAngle')}</th>
                  <th>{t('Ti_ColWidth')}</th>
                </tr>
              </thead>
              <tbody>
                {ok.lines.map((l) => (
                  <tr key={l.x}>
                    <td>{nm(l)}</td>
                    <td>
                      {signed(l.angle, 2)}° ± {Math.max(0.01, l.sigma).toFixed(2)}
                    </td>
                    <td>{l.width.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ok.dark && <div style={{ fontSize: 11 }}>{t('Ti_Dark')}</div>}
          </>
        )}
        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('Ti_Hint').replace('{n}', String(MEAN_COUNT))}</div>
      </div>
    </FloatingWindow>
  )
}
