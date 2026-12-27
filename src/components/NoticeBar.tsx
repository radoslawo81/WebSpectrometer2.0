// Shows the current notice (see app/notice.ts). {calPath} and {dataPath} are composed from the
// menu translation keys, so they always match the menu in the current language
import { showNotice, useNotice } from '../app/notice'
import { useT } from '../i18n'

export function NoticeBar() {
  const notice = useNotice()
  const t = useT()
  if (!notice) return null

  const vars: Record<string, string> = {
    ...notice.vars,
    calPath: `${t('Menu_File')} → ${t('MenuFile_LoadCalibration')}`,
    dataPath: `${t('Menu_File')} → ${t('MenuFile_LoadDataFile')}`,
  }
  const text = notice.keys.map((k) => t(k).replace(/\{(\w+)\}/g, (m, name: string) => vars[name] ?? m)).join(' ')
  const ok = notice.kind === 'ok'

  return (
    <div
      role={ok ? 'status' : 'alert'}
      style={{
        position: 'fixed',
        top: 70,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 2600,
        background: 'var(--surface)',
        border: `1px solid ${ok ? '#2e9e5b' : '#d64545'}`,
        borderLeftWidth: 5,
        borderRadius: 6,
        boxShadow: 'var(--shadow)',
        padding: '10px 14px',
        width: 'max-content',
        maxWidth: 'min(560px, calc(100vw - 24px))',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <span style={{ flex: 1, overflowWrap: 'anywhere' }}>{text}</span>
      <button type="button" className="toggle-btn" onClick={() => showNotice(null)}>
        OK
      </button>
    </div>
  )
}
