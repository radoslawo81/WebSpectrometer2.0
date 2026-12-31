// Player One camera settings (through the local bridge): exposure in ms, gain, offset, sensor info
import { useEffect, useState, type ReactNode } from 'react'
import { camera } from '../app/engine'
import { useT } from '../i18n'
import { NumericBox } from '../components/NumericBox'

// `children`: placed in the free space beside gain and offset
export function PoaControls({ children }: { children?: ReactNode }) {
  const t = useT()
  const [, force] = useState(0)
  const bridge = camera.poa

  useEffect(() => {
    if (!bridge) return
    bridge.onInfo = () => force((v) => v + 1)
    return () => {
      bridge.onInfo = null
    }
  }, [bridge])

  const info = bridge?.info
  if (!bridge || !info) return null
  const exp = info.exposureUs
  const gain = info.gain
  const offset = info.offset
  const row = { gap: 6, alignItems: 'center', fontSize: 11, margin: '1px 0' } as const

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4, borderTop: '1px solid var(--border, #ccc)', paddingTop: 4 }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
        {info.model} · {info.sensor} · {info.bitDepth}-bit · {info.usb3 ? 'USB3' : 'USB2'}
        {info.temperature !== null ? ` · ${info.temperature} °C` : ''}
      </div>
      {exp && (
        <div className="field-row" style={row}>
          <span style={{ width: 70 }}>{t('Poa_Exposure')}</span>
          <NumericBox
            value={exp.value / 1000}
            min={exp.min / 1000}
            max={exp.max / 1000}
            step={exp.value >= 10000 ? 1 : 0.1}
            decimals={exp.value < 10000 ? 2 : 0}
            width={80}
            onChange={(ms) => bridge.set({ exposureUs: Math.round(ms * 1000) })}
          />
          <span>ms</span>
          {exp.canAuto && (
            <label style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
              <input type="checkbox" checked={exp.auto} onChange={(e) => bridge.set({ autoExposure: e.target.checked })} />
              {t('Label_Auto')}
            </label>
          )}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {gain && (
            <div className="field-row" style={row}>
              <span style={{ width: 70 }}>{t('Poa_Gain')}</span>
              <NumericBox value={gain.value} min={gain.min} max={gain.max} defaultValue={gain.default} width={80} onChange={(g) => bridge.set({ gain: g })} />
            </div>
          )}
          {offset && (
            <div className="field-row" style={row}>
              <span style={{ width: 70 }}>{t('Poa_Offset')}</span>
              <NumericBox value={offset.value} min={offset.min} max={offset.max} defaultValue={offset.default} width={80} onChange={(o) => bridge.set({ offset: o })} />
            </div>
          )}
        </div>
        {children && <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>{children}</div>}
      </div>
    </div>
  )
}
