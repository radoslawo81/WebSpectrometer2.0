// Spectrum mosaic window (web-only): capture frames at successive grating angles and stitch them
// into one wide, high-resolution spectrum (automatic registration of every frame)
import { useEffect, useRef, useState } from 'react'
import { FloatingWindow } from '../components/FloatingWindow'
import { ToggleButton } from '../components/ToggleButton'
import { NumericBox } from '../components/NumericBox'
import { MiniChart, type ChartSeries } from '../components/MiniChart'
import { useT } from '../i18n'
import { loadDataIntoPipeline, subscribeEngineEvent, subscribeFrame } from '../app/engine'
import { getState, setRuntime, useAppState } from '../app/store'
import {
  addTileFiles,
  captureTile,
  clearTiles,
  currentSpectrumTile,
  getMosaicState,
  moveTile,
  removeTile,
  setMosaicOptions,
  updateTile,
  useMosaic,
} from '../app/mosaicStore'
import {
  framesNeeded,
  placedRange,
  probeLive,
  tileCentre,
  type LiveProbe,
  type MosaicTile,
  type MosaicDirection,
  type PlaceStatus,
} from '../core/mosaic'
import { downloadText } from '../core/files'
import { useWindowPos } from './useWindowPos'
import { ScanSection } from './ScanSection'
import { useScan } from '../app/scanStore'
import { useLiveAxis } from '../app/liveAxis'
import { useTurntable } from '../app/turntable'
import { setDial, useGrating } from '../app/gratingStore'
import { coverage } from '../core/gratingModel'

const COLORS = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd', '#ff7f0e', '#17becf', '#8c564b', '#e377c2']
const LIVE_COLOR = '#e07000'
const red = 'rgb(190,0,0)'
const green = 'rgb(0,110,0)'
const amber = 'rgb(170,100,0)'

const statusColor = (s: PlaceStatus) => (s === 'ok' || s === 'anchor' || s === 'fixed' ? green : s === 'weak' ? amber : s === 'motor' ? 'var(--text-muted)' : red)

function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.txt,.csv'
    input.multiple = true
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

function decimate(nms: ArrayLike<number>, vals: ArrayLike<number>, max: number): [number, number][] {
  const n = vals.length
  const d = Math.max(1, Math.ceil(n / max))
  const out: [number, number][] = []
  // Keep the extreme of each block so narrow lines stay visible
  for (let i = 0; i < n; i += d) {
    let bi = i
    for (let j = i; j < Math.min(n, i + d); j++) if (Math.abs(vals[j]) > Math.abs(vals[bi])) bi = j
    out.push([nms[bi], vals[bi]])
  }
  return out
}

export function MosaicWindow({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { runtime } = useAppState()
  const { tiles, options, result } = useMosaic()
  const [pos, onMove] = useWindowPos('mosaic', { x: 360, y: 90 })
  const [hint, setHint] = useState('')
  const [dialText, setDialText] = useState('')
  const grating = useGrating()
  const gFit = typeof grating.fit === 'string' ? null : grating.fit
  // Dial reading → approximate centre from the grating model (also updates the model's dial, which
  // sets the calibration when its auto-apply is on)
  const onDial = (s: string) => {
    setDialText(s)
    const v = Number.parseFloat(s.replace(',', '.'))
    if (!Number.isFinite(v)) return
    setDial(v)
    if (gFit) setHint(coverage(grating.setup, gFit.params, v).centre.toFixed(1))
  }
  const [fixedNext, setFixedNext] = useState(false)
  const [autoCapture, setAutoCapture] = useState(false)
  const [range, setRange] = useState({ from: 380, to: 700 })
  const [probe, setProbe] = useState<LiveProbe | null>(null)
  const [frameWidth, setFrameWidth] = useState<number | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [previewView, setPreviewView] = useState<'last' | 'all'>('last')
  const [previewSqrt, setPreviewSqrt] = useState(false)

  const scanning = useScan().running
  // The live scale follows the turntable: the current spectrum can be drawn among the frames
  const followOn = useLiveAxis().on
  const turntable = useTurntable().phase
  const following = followOn && turntable === 'on' && runtime.connected && runtime.fileMode === null
  const followingRef = useRef(following)
  followingRef.current = following
  const [liveTile, setLiveTile] = useState<MosaicTile | null>(null)
  // Frames of a scan have their own axis: the live overlap check needs the one of the camera image
  const live = runtime.connected && runtime.fileMode === null && !tiles.some((tl) => tl.motor) && !scanning
  // Keep the newest frame in view: after every capture the list scrolls to its last row
  const listRef = useRef<HTMLDivElement | null>(null)
  const prevCount = useRef(tiles.length)
  useEffect(() => {
    const el = listRef.current
    if (el && tiles.length > prevCount.current) el.scrollTop = el.scrollHeight
    prevCount.current = tiles.length
  }, [tiles.length])
  const autoRef = useRef(autoCapture)
  autoRef.current = autoCapture
  const history = useRef<number[]>([])
  // Capture waiting for clean averaging: with Average on, the block running while the grating
  // moved mixes two positions (lines appear twice), so the frame is taken at the end of a block
  // that started after the grating stopped
  const pendingRef = useRef<{ hint: number | null; fixed: boolean; blocks: number } | null>(null)
  const [pending, setPending] = useState<number | null>(null)
  const requestCapture = (hint: number | null, fixed: boolean, auto: boolean) => {
    const rt = getState().runtime
    const s = getState().settings
    if (rt.connected && rt.fileMode === null && s.AverageEnabled) {
      pendingRef.current = { hint, fixed, blocks: auto ? 2 : 1 }
      setPending(pendingRef.current.blocks)
      return
    }
    if (!captureTile('', hint, fixed)) setMsg(t('Mz_ErrEmpty'))
    else setMsg(null)
  }
  useEffect(
    () =>
      subscribeEngineEvent((e) => {
        const pc = pendingRef.current
        if (e !== 'averageDone' || !pc) return
        pc.blocks--
        if (pc.blocks > 0) {
          setPending(pc.blocks)
          return
        }
        pendingRef.current = null
        setPending(null)
        history.current = []
        if (!captureTile('', pc.hint, pc.fixed)) setMsg(t('Mz_ErrEmpty'))
        else setMsg(null)
      }),
    [],
  )

  // Live check (≈3× per second): where the current spectrum falls against the frames taken so far
  useEffect(() => {
    let last = 0
    return subscribeFrame(() => {
      const now = performance.now()
      if (now - last < 330) return
      last = now
      // Only the live camera: a loaded file (e.g. the mosaic itself after “Show”) is not a frame
      const rt = getState().runtime
      const cur = rt.connected && rt.fileMode === null ? currentSpectrumTile() : null
      setFrameWidth(cur ? cur.step * cur.values.length : null)
      setLiveTile(followingRef.current ? cur : null)
      const st = getMosaicState()
      if (!cur || st.tiles.length === 0 || !st.result || st.tiles.some((tl) => tl.motor)) {
        setProbe(null)
        history.current = []
        return
      }
      const p = probeLive(st.tiles, st.result, cur, st.options)
      setProbe(p)
      if (!p) return
      const h = history.current
      h.push(p.centre)
      if (h.length > 3) h.shift()
      // Auto capture: overlap at the planned value, good match, and the grating at rest (3 checks)
      const stepNm = cur.step
      const still = h.length === 3 && Math.max(...h) - Math.min(...h) < 3 * stepNm
      if (autoRef.current && !pendingRef.current && p.status === 'ok' && still && Math.abs(p.overlap - st.options.overlap) <= 0.05) {
        history.current = []
        requestCapture(null, false, true)
      }
    })
  }, [])

  const capture = () => {
    const h = Number.parseFloat(hint.replace(',', '.'))
    requestCapture(Number.isFinite(h) ? h : null, fixedNext, false)
    setHint('')
    setDialText('')
  }
  const addFiles = async () => {
    const files = await pickFiles()
    if (!files.length) return
    const bad = await addTileFiles(files)
    setMsg(bad.length ? t('Mz_ErrFiles').replace('{f}', bad.join(', ')) : null)
  }

  const show = () => {
    if (!result) return
    loadDataIntoPipeline(result.nms, result.values)
    setRuntime({ fileMode: t('Mz_FileMode').replace('{n}', String(tiles.length)), fileMeta: [] })
  }
  const save = () => {
    if (!result) return
    const head = [
      `# Mosaic: ${tiles.length} frames  overlap planned ${Math.round(options.overlap * 100)} %`,
      ...tiles.map((tl, i) => {
        const p = result.placements[i]
        const [a, b] = placedRange(tl, p, options.edgeCrop)
        return `# frame ${i + 1} ${tl.name.replace(/[;,]/g, ' ')}: ${a.toFixed(3)}-${b.toFixed(3)} nm  shift ${p.shift.toFixed(4)} nm  scale ${p.scale.toFixed(5)}  gain ${p.gain.toFixed(4)}  match ${p.score.toFixed(3)}  ${p.status}`
      }),
    ]
    const dec = result.nms.length > 1 && result.nms[1] - result.nms[0] < 0.01 ? 4 : 3
    downloadText(
      `mosaic_${tiles.length}x.csv`,
      `${head.join('\n')}\nNanometers;Intensity\n${result.values.map((v, i) => `${result.nms[i].toFixed(dec)};${v.toFixed(1)}`).join('\n')}\n`,
    )
  }

  const width = frameWidth ?? (tiles.length ? tiles[tiles.length - 1].step * tiles[tiles.length - 1].values.length : null)
  const stepNm = width !== null ? width * (1 - options.overlap) : null
  const need = width !== null ? framesNeeded(width, options.overlap, range.from, range.to) : null

  // Preview: by default only the last frames (to check each new seam), y axis fitted to what is shown
  const LAST_N = 3
  const sq = (v: number) => (previewSqrt ? Math.sign(v) * Math.sqrt(Math.abs(v)) : v)
  let xa = -Infinity
  let xb = Infinity
  const shown = following ? liveTile : null
  if (shown && previewView === 'last') {
    // The view moves with the spectrum, half a frame wider on each side
    const w = shown.step * shown.values.length
    xa = shown.nm0 - w / 2
    xb = shown.nm0 + 1.5 * w
  } else if (result && previewView === 'last' && tiles.length > LAST_N) {
    xa = Infinity
    xb = -Infinity
    for (let i = tiles.length - LAST_N; i < tiles.length; i++) {
      const [a0, b0] = placedRange(tiles[i], result.placements[i], options.edgeCrop)
      xa = Math.min(xa, a0)
      xb = Math.max(xb, b0)
    }
  }
  const inView = (x: number) => x >= xa && x <= xb
  const series: ChartSeries[] = []
  let yRange: { lo: number; hi: number } | null = null
  if (result) {
    tiles.forEach((tl, i) => {
      if (previewView === 'last' && !shown && i < tiles.length - LAST_N) return
      const p = result.placements[i]
      if (!p.included) return
      const c = tileCentre(tl)
      const n = tl.values.length
      const crop = Math.floor(n * options.edgeCrop)
      const nms: number[] = []
      const vals: number[] = []
      for (let k = crop; k < n - crop; k++) {
        const nm = c + p.scale * (tl.nm0 + k * tl.step - c) + p.shift
        if (!inView(nm)) continue
        nms.push(nm)
        vals.push(sq(tl.values[k] * p.gain))
      }
      if (nms.length < 2) return
      series.push({ points: decimate(nms, vals, 500), color: COLORS[i % COLORS.length], width: 1 })
    })
    const mn: number[] = []
    const mv: number[] = []
    for (let j = 0; j < result.nms.length; j++) {
      if (!inView(result.nms[j])) continue
      mn.push(result.nms[j])
      mv.push(sq(result.values[j]))
    }
    series.push({ points: decimate(mn, mv, 1200), color: '#000', width: 1.2 })
    // Y axis from the mosaic alone in the shown range (robust bottom, true top), so a frame with a
    // wrong gain cannot squash the curve to the bottom of the preview
    const v = mv.filter((x) => Number.isFinite(x)).sort((x, y) => x - y)
    if (v.length > 1) {
      const lo = v[Math.floor(v.length * 0.002)]
      const hi = v[v.length - 1]
      if (hi > lo) yRange = { lo: lo - (hi - lo) * 0.03, hi }
    }
  }

  if (shown) {
    const n = shown.values.length
    const nms = Float64Array.from({ length: n }, (_, k) => shown.nm0 + k * shown.step)
    const points = decimate(nms, shown.values.map(sq), 700)
    series.push({ points, color: LIVE_COLOR, width: 1 })
    const v = points.map((q) => q[1])
    const lo = Math.min(...v)
    const hi = Math.max(...v)
    if (hi > lo) yRange = { lo: Math.min(yRange?.lo ?? lo, lo), hi: Math.max(yRange?.hi ?? hi, hi) }
  }

  const dirBtn = (d: MosaicDirection, label: string, tip: string) => (
    <ToggleButton active={options.direction === d} onClick={() => setMosaicOptions({ direction: d })} title={tip}>
      {label}
    </ToggleButton>
  )

  const weakCount = result ? result.placements.filter((p) => !p.included).length : 0
  const fewLines = result ? result.placements.some((p) => (p.status === 'ok' || p.status === 'weak') && p.features < 2) : false

  return (
    <FloatingWindow title={t('Mz_Title')} x={pos.x} y={pos.y} width={640} onMove={onMove} onClose={onClose} className="compare-window">
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, maxHeight: 'calc(100vh - 90px)', overflowY: 'auto' }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t('Mz_Intro')}</div>

        <ScanSection frames={tiles.length} scanned={tiles.some((tl) => tl.motor)} />

        {/* Planning: overlap, direction, frames needed */}
        <div className="field-row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span title={t('Mz_OverlapTip')}>{t('Mz_Overlap')}</span>
          <input
            type="range"
            min={10}
            max={90}
            step={5}
            value={Math.round(options.overlap * 100)}
            onChange={(e) => setMosaicOptions({ overlap: Number(e.target.value) / 100 })}
            style={{ width: 100 }}
            title={t('Mz_OverlapTip')}
          />
          <span style={{ width: 36 }}>{Math.round(options.overlap * 100)} %</span>
          <ToggleButton onClick={() => setMosaicOptions({ overlap: 0.3 })} title={t('Mz_PresetManyTip')}>
            {t('Mz_PresetMany')}
          </ToggleButton>
          <ToggleButton onClick={() => setMosaicOptions({ overlap: 0.7 })} title={t('Mz_PresetFewTip')}>
            {t('Mz_PresetFew')}
          </ToggleButton>
          <span style={{ marginLeft: 8 }}>{t('Mz_Direction')}</span>
          {dirBtn(-1, '←', t('Mz_DirShorter'))}
          {dirBtn(0, '↔', t('Mz_DirAuto'))}
          {dirBtn(1, '→', t('Mz_DirLonger'))}
        </div>
        <div className="field-row" style={{ gap: 6, alignItems: 'center', fontSize: 11, flexWrap: 'wrap' }}>
          {width !== null && stepNm !== null ? (
            <span>
              {t('Mz_Plan')
                .replace('{w}', width.toFixed(1))
                .replace('{s}', stepNm.toFixed(1))}
            </span>
          ) : (
            <span style={{ color: 'var(--text-muted)' }}>{t('Mz_PlanNone')}</span>
          )}
          <span style={{ marginLeft: 8 }}>{t('Mz_Range')}</span>
          <NumericBox value={range.from} min={150} max={2500} width={48} onChange={(v) => setRange((r) => ({ ...r, from: v }))} />
          <span>–</span>
          <NumericBox value={range.to} min={150} max={2500} width={48} onChange={(v) => setRange((r) => ({ ...r, to: v }))} />
          <span>nm</span>
          {need !== null && need > 0 && <span>{t('Mz_Need').replace('{n}', String(need))}</span>}
        </div>

        {/* Capture */}
        <div className="field-row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--border, #ccc)', paddingTop: 6 }}>
          <ToggleButton onClick={capture} style={{ minWidth: 150 }} title={t('Mz_CaptureTip')}>
            {t('Mz_Capture').replace('{n}', String(tiles.length + 1))}
          </ToggleButton>
          <span title={t('Mz_HintTip')}>{t('Mz_Hint')}</span>
          <input
            type="text"
            inputMode="decimal"
            value={hint}
            placeholder="—"
            onChange={(e) => setHint(e.target.value)}
            style={{ width: 56 }}
            title={t('Mz_HintTip')}
          />
          <span>nm</span>
          {gFit && (
            <>
              <span title={t('Mz_DialTip')}>{t('Mz_Dial')}</span>
              <input
                type="text"
                inputMode="decimal"
                value={dialText}
                placeholder="—"
                onChange={(e) => onDial(e.target.value)}
                style={{ width: 52 }}
                title={t('Mz_DialTip')}
              />
              <span>°</span>
            </>
          )}
          <label style={{ display: 'flex', gap: 4, alignItems: 'center' }} title={t('Mz_FixedTip')}>
            <input type="checkbox" checked={fixedNext} onChange={(e) => setFixedNext(e.target.checked)} />
            {t('Mz_FixedNext')}
          </label>
        </div>
        <div className="field-row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', gap: 4, alignItems: 'center' }} title={t('Mz_AutoTip')}>
            <input type="checkbox" checked={autoCapture} disabled={!live} onChange={(e) => setAutoCapture(e.target.checked)} />
            {t('Mz_Auto')}
          </label>
          <ToggleButton onClick={() => void addFiles()} title={t('Mz_AddFilesTip')}>
            {t('Mz_AddFiles')}
          </ToggleButton>
          {tiles.length > 0 && !scanning && (
            <ToggleButton onClick={() => confirm(t('Mz_ClearConfirm')) && clearTiles()}>{t('Mz_Clear')}</ToggleButton>
          )}
        </div>
        {live && tiles.length > 0 && (
          <div style={{ fontSize: 11, color: probe ? statusColor(probe.status) : 'var(--text-muted)' }}>
            {probe && probe.status !== 'failed'
              ? t('Mz_Live')
                  .replace('{o}', String(Math.round(probe.overlap * 100)))
                  .replace('{t}', String(Math.round(options.overlap * 100)))
                  .replace('{c}', probe.centre.toFixed(1))
                  .replace('{m}', probe.score.toFixed(2)) +
                (Math.abs(probe.overlap - options.overlap) <= 0.05 ? ` · ${t('Mz_LiveReady')}` : '')
              : t('Mz_LiveLost')}
          </div>
        )}
        {pending !== null && (
          <div style={{ fontSize: 11, color: amber }}>{t('Mz_Waiting').replace('{n}', String(pending))}</div>
        )}
        {msg && <div style={{ fontSize: 11, color: red }}>{msg}</div>}

        {/* Frames */}
        {series.length > 0 && (tiles.length > 3 || (shown && tiles.length > 0)) && (
          <div className="field-row" style={{ gap: 6, alignItems: 'center', fontSize: 11 }}>
            <span>{t('Mz_Preview')}</span>
            <ToggleButton active={previewView === 'last'} onClick={() => setPreviewView('last')} title={t(shown ? 'Mz_PreviewLiveTip' : 'Mz_PreviewLastTip')}>
              {t(shown ? 'Mz_PreviewLive' : 'Mz_PreviewLast')}
            </ToggleButton>
            <ToggleButton active={previewView === 'all'} onClick={() => setPreviewView('all')}>
              {t('Mz_PreviewAll')}
            </ToggleButton>
            <ToggleButton active={previewSqrt} onClick={() => setPreviewSqrt(!previewSqrt)} title={t('Mz_PreviewSqrtTip')}>
              √
            </ToggleButton>
            {shown && <span style={{ color: LIVE_COLOR }}>— {t('Mz_LiveCurve')}</span>}
          </div>
        )}
        {series.length > 0 && (
          <div style={{ flexShrink: 0 }}>
          <MiniChart
            yFormat={previewSqrt ? (y) => (Math.sign(y) * y * y).toPrecision(3) : undefined}
            series={series}
            width={620}
            height={200}
            xMin={shown && Number.isFinite(xa) ? xa : undefined}
            xMax={shown && Number.isFinite(xb) ? xb : undefined}
            yMin={yRange?.lo}
            yMax={yRange?.hi}
            xFormat={(x) => x.toFixed(x < 1000 ? 1 : 0)}
          />
          </div>
        )}
        {tiles.length > 0 && result && (
          <div ref={listRef} style={{ maxHeight: 'min(260px, 32vh)', overflowY: 'auto', border: '1px solid #ddd', flexShrink: 0 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
            <thead style={{ position: 'sticky', top: 0, background: 'var(--panel-bg, #fff)', zIndex: 1 }}>
              <tr style={{ textAlign: 'right', borderBottom: '1px solid #bbb' }}>
                <th style={{ textAlign: 'left' }}>#</th>
                <th>{t('Mz_ColRange')}</th>
                <th title={t('Mz_ColShiftTip')}>{t('Mz_ColShift')}</th>
                <th title={t('Mz_ColScaleTip')}>{t('Mz_ColScale')}</th>
                <th title={t('Mz_ColGainTip')}>{t('Mz_ColGain')}</th>
                <th title={t('Mz_ColMatchTip')}>{t('Mz_ColMatch')}</th>
                <th title={t('Mz_FixedTip')}>{t('Mz_ColFixed')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tiles.map((tl, i) => {
                const p = result.placements[i]
                const [a, b] = placedRange(tl, p, options.edgeCrop)
                const registered = p.status !== 'anchor' && p.status !== 'fixed'
                return (
                  <tr
                    key={tl.id}
                    style={{
                      textAlign: 'right',
                      borderBottom: '1px solid #eee',
                      background: i === tiles.length - 1 ? 'rgba(255, 220, 120, 0.35)' : undefined,
                      opacity: p.included ? 1 : 0.55,
                    }}
                  >
                    <td style={{ textAlign: 'left', color: COLORS[i % COLORS.length], fontWeight: 600 }} title={tl.name}>
                      {i + 1}
                      {tl.hint !== null && <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}> ~{tl.hint}</span>}
                    </td>
                    <td>
                      {a.toFixed(2)}–{b.toFixed(2)}
                    </td>
                    <td>{registered ? `${p.shift >= 0 ? '+' : ''}${p.shift.toFixed(3)}` : '—'}</td>
                    <td>{registered ? `${p.scale.toFixed(4)}${p.scaleFitted ? '' : '*'}` : '—'}</td>
                    <td>{p.gain.toFixed(3)}</td>
                    <td style={{ color: statusColor(p.status) }} title={t(`Mz_St_${p.status}`)}>
                      {p.status === 'motor'
                        ? t('Mz_ByMotor')
                        : registered
                        ? `${p.score.toFixed(2)} · ${Math.round(p.overlap * 100)} % · ${p.features}${p.included ? '' : ` · ${t('Mz_Skipped')}`}`
                        : t(p.status === 'anchor' ? 'Mz_Anchor' : 'Mz_Fixed')}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <input type="checkbox" checked={tl.fixed} onChange={(e) => updateTile(tl.id, { fixed: e.target.checked })} />
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="toggle-btn" style={{ padding: '0 4px' }} disabled={i === 0} onClick={() => moveTile(tl.id, -1)}>
                        ↑
                      </button>
                      <button
                        type="button"
                        className="toggle-btn"
                        style={{ padding: '0 4px' }}
                        disabled={i === tiles.length - 1}
                        onClick={() => moveTile(tl.id, 1)}
                      >
                        ↓
                      </button>
                      <button type="button" className="toggle-btn" style={{ padding: '0 4px' }} onClick={() => removeTile(tl.id)} title={t('Mz_Remove')}>
                        ×
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
        {weakCount > 0 && <div style={{ fontSize: 11, color: amber }}>{t('Mz_WarnWeak').replace('{n}', String(weakCount))}</div>}
        {fewLines && <div style={{ fontSize: 11, color: amber }}>{t('Mz_WarnFew')}</div>}


        {/* Options */}
        <div className="field-row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
          <span title={t('Mz_ScaleTip')}>{t('Mz_Scale')}</span>
          {(['auto', 'on', 'off'] as const).map((m) => (
            <ToggleButton key={m} active={options.fitScale === m} onClick={() => setMosaicOptions({ fitScale: m })} title={t('Mz_ScaleTip')}>
              {t(`Mz_Scale_${m}`)}
            </ToggleButton>
          ))}
          <label style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 8 }} title={t('Mz_GainTip')}>
            <input type="checkbox" checked={options.matchGain} onChange={(e) => setMosaicOptions({ matchGain: e.target.checked })} />
            {t('Mz_Gain')}
          </label>
          <label style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 8 }} title={t('Mz_IncludeTip')}>
            <input
              type="checkbox"
              checked={options.includeUncertain}
              onChange={(e) => setMosaicOptions({ includeUncertain: e.target.checked })}
            />
            {t('Mz_Include')}
          </label>
          <span style={{ marginLeft: 8 }} title={t('Mz_CropTip')}>
            {t('Mz_Crop')}
          </span>
          <NumericBox
            value={Math.round(options.edgeCrop * 100)}
            min={0}
            max={20}
            defaultValue={2}
            width={36}
            onChange={(v) => setMosaicOptions({ edgeCrop: v / 100 })}
          />
          <span>%</span>
        </div>

        {result && (
          <>
            <div style={{ fontSize: 11 }}>
              {t('Mz_Result')
                .replace('{n}', String(tiles.length))
                .replace('{a}', result.nms[0].toFixed(2))
                .replace('{b}', result.nms[result.nms.length - 1].toFixed(2))
                .replace('{s}', (result.nms.length > 1 ? result.nms[1] - result.nms[0] : 0).toFixed(4))}
              {result.gapNm > 0 && <span style={{ color: red }}> · {t('Mz_Gap').replace('{g}', result.gapNm.toFixed(2))}</span>}
            </div>
            <div className="field-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
              <ToggleButton onClick={save}>{t('Mz_Save')}</ToggleButton>
              <ToggleButton onClick={show}>{t('Mz_Show')}</ToggleButton>
            </div>
          </>
        )}
        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('Mz_Footer')}</div>
      </div>
    </FloatingWindow>
  )
}
