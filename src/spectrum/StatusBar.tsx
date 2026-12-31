// Bottom status bar (§9)
import { setSettings, useAppState } from '../app/store'
import { useT } from '../i18n'
import { NumericBox } from '../components/NumericBox'
import { ToggleButton } from '../components/ToggleButton'
import { useLight } from '../app/lightStore'
import { useTrans } from '../app/transStore'
import type { SpectrumMeasure } from './SpectrumView'

// Peak area format tiers (§9)
function formatPeakArea(v: number): string {
  if (v >= 100000) return `${Math.round(v / 1000)} K`
  if (v >= 10000) return `${(v / 1000).toFixed(1)} K`
  if (v >= 1000) return String(Math.round(v))
  return v.toFixed(1)
}

export function StatusBar({ measure }: { measure: SpectrumMeasure | null }) {
  const { settings, runtime } = useAppState()
  const { response } = useLight()
  const { blank } = useTrans()
  const t = useT()

  // While a calibration point is being adjusted: this area shows the orange-background TRIM message instead (§12.2)
  const measureText = runtime.trimInfo
    ? runtime.trimInfo
    : measure?.mode === 'transmission'
      ? `T ${Number.isFinite(measure.value) ? `${measure.value.toFixed(1)} %` : '—'} @ ${measure.nm.toFixed(1)} nm`
      : measure
      ? `${measure.mode === 'value' ? t('St_Value') : t('St_Max')} ${Math.round(measure.value)} @ ${measure.nm.toFixed(1)} nm   ${t('St_PeakArea')} ${formatPeakArea(measure.peakArea)}`
      : ''

  return (
    <div className="status-bar">
      <span className={settings.LogScale !== 0 ? 'label-highlight' : ''}>{t('Label_LogScale')}</span>
      <NumericBox
        value={settings.LogScale}
        min={-10}
        max={10}
        step={0.2}
        decimals={1}
        defaultValue={0}
        highlight={settings.LogScale !== 0}
        onChange={(v) => setSettings({ LogScale: v })}
      />
      <ToggleButton active={settings.Dips} onClick={() => setSettings({ Dips: !settings.Dips })}>
        {t('btn_Dips')}
      </ToggleButton>
      <ToggleButton active={settings.Peaks} onClick={() => setSettings({ Peaks: !settings.Peaks })}>
        {t('btn_Peaks')}
      </ToggleButton>
      <ToggleButton active={settings.Fwhm} title={t('Tip_Fwhm')} onClick={() => setSettings({ Fwhm: !settings.Fwhm })}>
        {t('btn_Fwhm')}
      </ToggleButton>
      <ToggleButton
        active={settings.LinesVisible || settings.LinesOverlay || settings.LinesIdentify}
        title={t('Tip_Lines')}
        onClick={() => setSettings({ LinesVisible: !settings.LinesVisible })}
      >
        {t('btn_Lines')}
      </ToggleButton>
      <ToggleButton
        active={settings.ResponseCorrected && !!response}
        title={response ? t('Tip_Corrected') : t('Tip_CorrectedNone')}
        onClick={() => response && setSettings({ ResponseCorrected: !settings.ResponseCorrected })}
        style={response ? undefined : { opacity: 0.5 }}
      >
        {t('btn_Corrected')}
      </ToggleButton>
      <ToggleButton
        active={settings.TransOnGraph && !!blank}
        title={t(blank ? 'Tr_GraphTip' : 'Tr_GraphTipNone')}
        onClick={() => setSettings(blank ? { TransOnGraph: !settings.TransOnGraph } : { TransVisible: true })}
        style={blank ? undefined : { opacity: 0.5 }}
      >
        {t('Tr_GraphButton')}
      </ToggleButton>
      <ToggleButton active={settings.Colors} onClick={() => setSettings({ Colors: !settings.Colors })}>
        {t('btn_Colors')}
      </ToggleButton>
      <ToggleButton active={settings.BandsBar} title={t('Tip_Bands')} onClick={() => setSettings({ BandsBar: !settings.BandsBar })}>
        {t('btn_Bands')}
      </ToggleButton>
      <span className={`status-measure${runtime.trimInfo ? ' status-trim' : ''}`}>{measureText}</span>
      <div style={{ flex: 1 }} />
      <ToggleButton active={settings.TrimScale} onClick={() => setSettings({ TrimScale: !settings.TrimScale })}>
        {t('btn_TrimScale')}
      </ToggleButton>
    </div>
  )
}
