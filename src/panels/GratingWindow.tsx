// Grating model window (web-only): wavelength calibration of a rotating-grating spectrograph
// (Sol'Ex) from the scale ring angle. See core/gratingModel.ts for the model.
import { useMemo, useState, type CSSProperties } from 'react'
import { FloatingWindow } from '../components/FloatingWindow'
import { NumericBox } from '../components/NumericBox'
import { ToggleButton } from '../components/ToggleButton'
import { useT } from '../i18n'
import { getState, setSettings, useAppState } from '../app/store'
import { camera, pipeline } from '../app/engine'
import {
  addGratingPoint,
  applyModel,
  clearGratingPoints,
  exportGrating,
  importGrating,
  removeGratingPoint,
  setAutoApply,
  setDial,
  setGratingSetup,
  updateGratingPoint,
  useGrating,
  type ApplyResult,
} from '../app/gratingStore'
import { binToU, coverage, dialFor, dialForAt, modelNm } from '../core/gratingModel'
import { findPeaks } from '../core/autocal'
import { binToNm, nmToBin } from '../core/calibration'
import { LINES, type LineSet } from '../core/lines'
import { downloadText, pickFile } from '../core/files'
import { useWindowPos } from './useWindowPos'

const GRATINGS = [3600, 2400, 1800, 1200, 600, 300, 150]
const REF_SETS: LineSet[] = ['Hg', 'Ne', 'Ar', 'Laser', 'He', 'Na', 'H']
const REF_LINES = LINES.filter((l) => REF_SETS.includes(l.set) && l.kind === 'emission').sort((a, b) => a.nm - b.nm)

interface Peak {
  bin: number
  height: number
}

const parseNum = (s: string): number => Number.parseFloat(s.replace(',', '.'))

// Lines in the spectrum shown now, as sensor bins: from the raw per-bin signal of a live camera,
// otherwise from the displayed spectrum converted through the current calibration
function currentPeaks(): Peak[] {
  const st = getState()
  const n = pipeline.numSamples
  const live = st.runtime.connected && st.runtime.fileMode === null
  let peaks: Peak[]
  if (live) {
    peaks = findPeaks(pipeline.iir, 0, n, false).map((p) => ({ bin: p.x, height: p.height }))
  } else {
    peaks = findPeaks(pipeline.uncorrected, pipeline.nmMin, pipeline.nmMax, false).map((p) => ({
      bin: nmToBin(st.calibration, p.x),
      height: p.height,
    }))
  }
  return peaks.slice(0, 12).sort((a, b) => a.bin - b.bin)
}

function DecimalInput({ value, onChange, width = 56, placeholder, title }: { value: string; onChange: (s: string) => void; width?: number; placeholder?: string; title?: string }) {
  return <input type="text" inputMode="decimal" value={value} placeholder={placeholder} title={title} onChange={(e) => onChange(e.target.value)} style={{ width }} />
}

export function GratingWindow({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [pos, onMove] = useWindowPos('grating', { x: 360, y: 80 })
  const g = useGrating()
  const { settings, runtime, calibration } = useAppState()
  const fit = typeof g.fit === 'string' ? null : g.fit
  const n = runtime.numSamples
  const flip = settings.FlipH

  const [dialText, setDialText] = useState(g.dial !== null ? String(g.dial) : '')
  const [peaks, setPeaks] = useState<Peak[]>([])
  // Lines picked by hand (peak index → ref line nm as string, '' = none); other peaks follow the suggestion
  const [choice, setChoice] = useState<Record<number, string>>({})
  const [manual, setManual] = useState({ bin: '', nm: '', order: '1' })
  const [applyMsg, setApplyMsg] = useState<ApplyResult | null>(null)
  // Last "Fit scale to this line": the line and the dial the model needed to put it on its peak
  const [anchor, setAnchor] = useState<{ nm: number; dial: number; reading: number | null } | null>(null)
  const [goto, setGoto] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const dial = g.dial
  const uToBin = (u: number) => (flip ? 1 - u : u) * n - 0.5

  const onDial = (s: string) => {
    setDialText(s)
    const v = parseNum(s)
    setDial(Number.isFinite(v) ? v : null)
    setApplyMsg(null)
    setAnchor(null)
  }

  // Expected wavelength of a bin now: from the model at the current dial, else from the current calibration
  const expectedNm = (bin: number): number => {
    if (fit && dial !== null) return modelNm(g.setup, fit.params, dial, binToU(bin, n, flip))
    return binToNm(calibration, bin)
  }

  const nearestRef = (nm: number): string => {
    let best = ''
    let bd = fit && dial !== null ? 2 : 4
    for (const l of REF_LINES) {
      const d = Math.abs(l.nm - nm)
      if (d < bd) {
        bd = d
        best = String(l.nm)
      }
    }
    return best
  }

  const find = () => {
    const p = currentPeaks()
    setPeaks(p)
    setChoice({})
    setMsg(p.length ? null : t('Gm_NoPeaks'))
  }

  // Suggested reference line per peak, recomputed from the current model / calibration on every
  // render (a calibration changed after "Find lines" updates them). Each line goes only to the peak
  // closest to it, so a line is never proposed twice
  const suggested = useMemo(() => {
    const cand = peaks.map((q) => {
      const e = expectedNm(q.bin)
      const nm = nearestRef(e)
      return { nm, d: nm ? Math.abs(Number(nm) - e) : Infinity }
    })
    return cand.map((c, i) => (c.nm && cand.every((o, j) => j === i || o.nm !== c.nm || o.d > c.d || (o.d === c.d && j > i)) ? c.nm : ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peaks, calibration, fit, dial, n, flip, g.setup])
  const pick = (i: number): string => choice[i] ?? suggested[i] ?? ''

  const needDial = (): boolean => {
    if (dial === null) {
      setMsg(t('Gm_NeedDial'))
      return true
    }
    return false
  }

  const addPeak = (i: number) => {
    if (needDial() || dial === null) return
    const nm = parseNum(pick(i))
    if (!Number.isFinite(nm)) return
    const line = REF_LINES.find((l) => l.nm === nm)
    addGratingPoint({ dial, u: binToU(peaks[i].bin, n, flip), nm, order: 1, label: line ? line.label : '', use: true })
    setMsg(null)
  }

  // Pin the model to one known line: find the dial at which the model puts the line exactly on its
  // peak and set the calibration for that dial. Fixes the dial reading error (≈ 10 nm per degree)
  const anchorTo = (i: number) => {
    if (!fit) return
    const nm = parseNum(pick(i))
    if (!Number.isFinite(nm)) return
    const d = dialForAt(g.setup, fit.params, nm, binToU(peaks[i].bin, n, flip))
    if (d === null) return void setMsg(t('Gm_AnchorFailed'))
    const r = applyModel(d)
    setApplyMsg(r === 'ok' ? null : r)
    setAnchor(r === 'ok' ? { nm, dial: d, reading: dial } : null)
    setMsg(null)
  }

  const addManual = () => {
    if (needDial() || dial === null) return
    const bin = parseNum(manual.bin)
    const nm = parseNum(manual.nm)
    const order = Math.max(1, Math.round(parseNum(manual.order) || 1))
    if (!Number.isFinite(bin) || !Number.isFinite(nm) || bin < 0 || bin > n) return
    addGratingPoint({ dial, u: binToU(bin, n, flip), nm, order, label: nm === 0 ? t('Gm_ZeroOrder') : '', use: true })
    setManual({ bin: '', nm: '', order: '1' })
    setMsg(null)
  }

  const apply = () => {
    if (dial === null) return void setMsg(t('Gm_NeedDial'))
    setApplyMsg(applyModel(dial))
    setAnchor(null)
  }

  const flipAndApply = () => {
    const next = !settings.FlipH
    setSettings({ FlipH: next })
    camera.roi = { startY: settings.StartY, sizeY: settings.SizeY, flipH: next }
    if (dial !== null) setTimeout(() => setApplyMsg(applyModel(dial)), 0)
  }

  const save = () => downloadText('GratingModel.json', exportGrating())
  const load = async () => {
    const f = await pickFile('.json,application/json')
    if (!f) return
    setMsg(importGrating(await f.text()) ? null : t('Gm_BadFile'))
  }

  const cov = useMemo(() => (fit && dial !== null ? coverage(g.setup, fit.params, dial) : null), [fit, dial, g.setup])
  // Sign of dλ/d(dial) where the points are (or at the current reading)
  const refDial = dial ?? (g.points.length ? g.points[0].dial : 0)
  const dialSlope = fit ? modelNm(g.setup, fit.params, refDial + 0.1, 0.5) - modelNm(g.setup, fit.params, refDial, 0.5) : 0
  const gotoNm = parseNum(goto)
  const gotoDial = fit && Number.isFinite(gotoNm) && gotoNm > 0 ? dialFor(g.setup, fit.params, gotoNm) : null

  const fitMsg =
    g.fit === 'few' ? t('Gm_FitFew') : g.fit === 'positions' ? t('Gm_FitPositions') : g.fit === 'failed' ? t('Gm_FitFailed') : null
  const sig = (v: number, d: number) => (Number.isFinite(v) ? ` ± ${v.toFixed(d)}` : '')
  const sign = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`

  const section: CSSProperties = { borderTop: '1px solid var(--border, #ccc)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }
  const row: CSSProperties = { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }
  const muted: CSSProperties = { fontSize: 11, color: 'var(--text-muted)' }

  return (
    <FloatingWindow title={t('Gm_Title')} x={pos.x} y={pos.y} width={520} onMove={onMove} onClose={onClose} className="compare-window">
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, maxHeight: 'calc(100vh - 140px)', overflowY: 'auto' }}>
        <div style={muted}>{t('Gm_Intro')}</div>

        {/* Instrument */}
        <div style={section}>
          <b>{t('Gm_Setup')}</b>
          <div style={row}>
            <span title={t('Gm_LinesTip')}>{t('Gm_Lines')}</span>
            <select value={GRATINGS.includes(g.setup.lines) ? g.setup.lines : ''} onChange={(e) => e.target.value && setGratingSetup({ lines: Number(e.target.value) })}>
              {GRATINGS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
              {!GRATINGS.includes(g.setup.lines) && <option value="">{g.setup.lines}</option>}
            </select>
            <NumericBox value={g.setup.lines} min={10} max={6000} width={50} onChange={(v) => setGratingSetup({ lines: v })} />
            <span>l/mm</span>
            <span style={{ marginLeft: 8 }} title={t('Gm_DevTip')}>
              {t('Gm_Dev')}
            </span>
            <NumericBox value={g.setup.deviation} min={1} max={120} step={0.1} decimals={1} width={44} onChange={(v) => setGratingSetup({ deviation: v })} />
            <span>°</span>
          </div>
          <div style={row}>
            <span title={t('Gm_FocalTip')}>{t('Gm_Focal')}</span>
            <NumericBox value={g.setup.focal} min={5} max={2000} width={44} onChange={(v) => setGratingSetup({ focal: v })} />
            <span>mm</span>
            <span style={{ marginLeft: 8 }} title={t('Gm_PixelTip')}>
              {t('Gm_Pixel')}
            </span>
            <NumericBox value={g.setup.pixel} min={0.5} max={50} step={0.01} decimals={2} width={44} onChange={(v) => setGratingSetup({ pixel: v })} />
            <span>µm ×</span>
            <NumericBox value={g.setup.samples} min={10} max={20000} width={50} onChange={(v) => setGratingSetup({ samples: v })} />
            <span title={t('Gm_SamplesTip')}>{t('Gm_Samples')}</span>
            {n >= 10 && n !== g.setup.samples && (
              <ToggleButton onClick={() => setGratingSetup({ samples: n })} title={t('Gm_SamplesTip')}>
                = {n}
              </ToggleButton>
            )}
          </div>
          <div style={row}>
            <label title={t('Gm_FitDevTip')} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="checkbox" checked={g.setup.fitDeviation} onChange={(e) => setGratingSetup({ fitDeviation: e.target.checked })} />
              {t('Gm_FitDev')}
            </label>
            <label title={t('Gm_FitTiltTip')} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="checkbox" checked={g.setup.fitTilt} onChange={(e) => setGratingSetup({ fitTilt: e.target.checked })} />
              {t('Gm_FitTilt')}
            </label>
          </div>
        </div>

        {/* Dial */}
        <div style={section}>
          <div style={row}>
            <b title={t('Gm_DialTip')}>{t('Gm_Dial')}</b>
            <DecimalInput value={dialText} onChange={onDial} width={64} placeholder="—" title={t('Gm_DialTip')} />
            <span>°</span>
            {cov && (
              <span>
                {t('Gm_Coverage')
                  .replace('{c}', cov.centre.toFixed(2))
                  .replace('{lo}', cov.lo.toFixed(1))
                  .replace('{hi}', cov.hi.toFixed(1))
                  .replace('{d}', cov.perDeg.toFixed(1))}
              </span>
            )}
          </div>
        </div>

        {/* Points */}
        <div style={section}>
          <div style={row}>
            <b>{t('Gm_AddPoints')}</b>
            <ToggleButton onClick={find} title={t('Gm_FindTip')}>
              {t('Gm_Find')}
            </ToggleButton>
          </div>
          {peaks.length > 0 && (
            <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                <thead>
                  <tr style={{ background: 'var(--surface-2)' }}>
                    <th style={{ textAlign: 'right' }}>{t('Gm_Pos')}</th>
                    <th style={{ textAlign: 'right' }} title={t('Gm_ExpTip')}>
                      {t('Gm_Exp')}
                    </th>
                    <th style={{ textAlign: 'left' }}>{t('Gm_RefLine')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {peaks.map((p, i) => (
                    <tr key={i}>
                      <td style={{ textAlign: 'right' }}>{p.bin.toFixed(1)}</td>
                      <td style={{ textAlign: 'right' }}>{expectedNm(p.bin).toFixed(2)}</td>
                      <td>
                        <select value={pick(i)} onChange={(e) => setChoice((c) => ({ ...c, [i]: e.target.value }))} style={{ maxWidth: 200 }}>
                          <option value="">—</option>
                          {REF_LINES.map((l) => (
                            <option key={`${l.set}${l.nm}`} value={String(l.nm)}>
                              {`${l.nm.toFixed(2)}  ${l.label}${l.approx ? ' ~' : ''}${l.cal ? '' : ' ·'}`}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <ToggleButton onClick={() => addPeak(i)} disabled={!pick(i)}>
                          {t('Gm_Add')}
                        </ToggleButton>{' '}
                        <ToggleButton onClick={() => anchorTo(i)} disabled={!pick(i) || !fit} title={t('Gm_AnchorTip')}>
                          {t('Gm_Anchor')}
                        </ToggleButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={row} title={t('Gm_ManualTip')}>
            <span>{t('Gm_Manual')}</span>
            <DecimalInput value={manual.bin} onChange={(s) => setManual((m) => ({ ...m, bin: s }))} width={56} placeholder={t('Gm_Pos')} />
            <span>→</span>
            <DecimalInput value={manual.nm} onChange={(s) => setManual((m) => ({ ...m, nm: s }))} width={60} placeholder="nm" />
            <span>{t('Gm_Order')}</span>
            <DecimalInput value={manual.order} onChange={(s) => setManual((m) => ({ ...m, order: s }))} width={24} />
            <ToggleButton onClick={addManual}>{t('Gm_Add')}</ToggleButton>
          </div>
          {msg && <div style={{ color: 'rgb(190,0,0)', fontSize: 11 }}>{msg}</div>}

          {g.points.length > 0 && (
            <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid var(--border)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                <thead style={{ position: 'sticky', top: 0 }}>
                  <tr style={{ background: 'var(--surface-2)' }}>
                    <th title={t('Gm_UseTip')}>{t('Gm_Use')}</th>
                    <th style={{ textAlign: 'right' }}>{t('Gm_DialShort')}</th>
                    <th style={{ textAlign: 'right' }}>{t('Gm_Pos')}</th>
                    <th style={{ textAlign: 'right' }}>nm</th>
                    <th style={{ textAlign: 'left' }} />
                    <th style={{ textAlign: 'right' }} title={t('Gm_ResTip')}>
                      {t('Gm_Res')}
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...g.points]
                    .sort((a, b) => a.dial - b.dial || a.u - b.u)
                    .map((p) => {
                      const k = g.points.indexOf(p)
                      const r = fit ? fit.residuals[k] : NaN
                      return (
                        <tr key={p.id} style={{ opacity: p.use ? 1 : 0.6 }}>
                          <td style={{ textAlign: 'center' }}>
                            <input type="checkbox" checked={p.use} onChange={(e) => updateGratingPoint(p.id, { use: e.target.checked })} />
                          </td>
                          <td style={{ textAlign: 'right' }}>{p.dial.toFixed(2)}°</td>
                          <td style={{ textAlign: 'right' }}>{uToBin(p.u).toFixed(1)}</td>
                          <td style={{ textAlign: 'right' }}>{p.nm.toFixed(2)}</td>
                          <td>
                            {p.label}
                            {p.order > 1 ? ` (${p.order}.)` : ''}
                          </td>
                          <td style={{ textAlign: 'right', color: Number.isFinite(r) && Math.abs(r) > 3 * Math.max(fit?.rms ?? 0, 0.2) ? 'rgb(190,0,0)' : undefined }}>
                            {Number.isFinite(r) ? sign(r) : '—'}
                          </td>
                          <td>
                            <button type="button" className="toggle-btn" onClick={() => removeGratingPoint(p.id)} title={t('Gm_Remove')}>
                              ✕
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          )}
          <div style={row}>
            <ToggleButton onClick={save} disabled={!g.points.length}>
              {t('Gm_Save')}
            </ToggleButton>
            <ToggleButton onClick={load}>{t('Gm_Load')}</ToggleButton>
            <ToggleButton onClick={clearGratingPoints} disabled={!g.points.length}>
              {t('Gm_Clear')}
            </ToggleButton>
          </div>
        </div>

        {/* Fit */}
        <div style={section}>
          <b>{t('Gm_Model')}</b>
          {fitMsg && <div style={{ color: 'rgb(160,90,0)', fontSize: 11 }}>{fitMsg}</div>}
          {fit && (
            <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '1px 10px', fontSize: 11 }}>
              <span title={t('Gm_ZeroTip')}>{t('Gm_Zero')}</span>
              <span>
                {fit.params.zero.toFixed(3)}°{sig(fit.sigma.zero, 3)}
              </span>
              <span>{t('Gm_Focal')}</span>
              <span>
                {fit.params.focal.toFixed(1)} mm{sig(fit.sigma.focal, 1)}
              </span>
              <span>{t('Gm_Dev')}</span>
              <span>
                {fit.params.deviation.toFixed(2)}°{fit.fitted.includes('deviation') ? sig(fit.sigma.deviation, 2) : ` (${t('Gm_Fixed')})`}
              </span>
              {fit.fitted.includes('tilt') && (
                <>
                  <span>{t('Gm_Tilt')}</span>
                  <span>
                    {fit.params.tilt.toFixed(1)}°{sig(fit.sigma.tilt, 1)}
                  </span>
                </>
              )}
              <span>{t('Gm_Rms')}</span>
              <span>
                {fit.used > fit.fitted.length ? `${fit.rms.toFixed(3)} nm` : t('Gm_RmsNeedMore')} ({t('Gm_Used').replace('{n}', String(fit.used))})
              </span>
              <span>{t('Gm_DirLabel')}</span>
              <span>{t(dialSlope > 0 ? 'Gm_DirLonger' : 'Gm_DirShorter')}</span>
            </div>
          )}
          {fit && fit.fitted.includes('deviation') === false && g.setup.fitDeviation && <div style={muted}>{t('Gm_DevNeeds')}</div>}
        </div>

        {/* Use */}
        <div style={section}>
          <div style={row}>
            <ToggleButton onClick={apply} disabled={!fit || dial === null} title={t('Gm_ApplyTip')}>
              {t('Gm_Apply').replace('{a}', dial !== null ? dial.toFixed(2) : '—')}
            </ToggleButton>
            <label title={t('Gm_AutoTip')} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="checkbox" checked={g.autoApply} onChange={(e) => setAutoApply(e.target.checked)} />
              {t('Gm_Auto')}
            </label>
          </div>
          {applyMsg === 'ok' && <div style={{ color: 'rgb(0,120,0)', fontSize: 11 }}>{t('Gm_Applied')}</div>}
          {anchor && (
            <div style={{ color: 'rgb(0,120,0)', fontSize: 11 }}>
              {t('Gm_Anchored')
                .replace('{nm}', anchor.nm.toFixed(2))
                .replace('{d}', anchor.dial.toFixed(2))
                .replace('{off}', anchor.reading !== null ? sign(anchor.dial - anchor.reading) : '—')}
            </div>
          )}
          {applyMsg === 'nocamera' && <div style={{ color: 'rgb(190,0,0)', fontSize: 11 }}>{t('Gm_NoCamera')}</div>}
          {applyMsg === 'reversed' && (
            <div style={{ ...row, color: 'rgb(190,0,0)', fontSize: 11 }}>
              {t('Gm_Reversed')}
              <ToggleButton onClick={flipAndApply}>{t('chk_FlipH')}</ToggleButton>
            </div>
          )}
          <div style={row} title={t('Gm_GotoTip')}>
            <span>{t('Gm_Goto')}</span>
            <DecimalInput value={goto} onChange={setGoto} width={56} placeholder="nm" />
            <span>nm →</span>
            <b>{gotoDial !== null ? `${gotoDial.toFixed(2)}°` : '—'}</b>
          </div>
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{t('Gm_Hint')}</div>
      </div>
    </FloatingWindow>
  )
}
