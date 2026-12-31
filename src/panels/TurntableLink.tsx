// Connection to the motorized grating: Wi-Fi / USB, address, connect (turntable panel and scan section)
import { ToggleButton } from '../components/ToggleButton'
import { useT } from '../i18n'
import { useScan } from '../app/scanStore'
import { configureTurntable, connectTurntable, disconnectTurntable, useTurntable } from '../app/turntable'

export function TurntableLink() {
  const t = useT()
  const tt = useTurntable()
  const scan = useScan()
  return (
    <>
      {(['wifi', 'usb'] as const).map((l) => (
        <ToggleButton key={l} active={tt.link === l} disabled={tt.phase !== 'off'} onClick={() => configureTurntable({ link: l })} title={t(`Tt_${l}Tip`)}>
          {l === 'wifi' ? 'Wi-Fi' : 'USB'}
        </ToggleButton>
      ))}
      {tt.link === 'wifi' && (
        <input
          type="text"
          className="text-box"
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
        <ToggleButton disabled={tt.phase === 'connecting' || scan.checking} onClick={() => void connectTurntable()}>
          {t('Tt_Connect')}
        </ToggleButton>
      )}
    </>
  )
}
