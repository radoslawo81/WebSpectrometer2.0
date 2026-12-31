// Shows the current notice (see app/notice.ts). {calPath} and {dataPath} are composed from the
// menu translation keys, so they always match the menu in the current language
import { showNotice, useNotice } from '../app/notice'
import { useState } from 'react'
import { useT } from '../i18n'

export function NoticeBar() {
  const notice = useNotice()
  const t = useT()
  const [copied, setCopied] = useState<string | null>(null)
  if (!notice) return null

  const vars: Record<string, string> = {
    ...notice.vars,
    calPath: `${t('Menu_File')} → ${t('MenuFile_LoadCalibration')}`,
    dataPath: `${t('Menu_File')} → ${t('MenuFile_LoadDataFile')}`,
  }
  const text = notice.keys.map((k) => t(k).replace(/\{(\w+)\}/g, (m, name: string) => vars[name] ?? m)).join(' ')
  const ok = notice.kind !== 'error'
  const color = { ok: '#2e9e5b', error: '#d64545', info: '#1d5fd1' }[notice.kind]
  const copy = notice.copy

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
        border: `1px solid ${color}`,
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
      <div style={{ flex: 1, overflowWrap: 'anywhere' }}>
        {text}
        {copy && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
            <code style={{ flex: 1, userSelect: 'text', fontFamily: 'var(--mono)', fontSize: 10.5, background: 'var(--surface-2)', padding: '4px 6px', borderRadius: 4 }}>{copy}</code>
            <button
              type="button"
              className="toggle-btn"
              onClick={() => void navigator.clipboard.writeText(copy).then(() => setCopied(copy)).catch(() => undefined)}
            >
              {t(copied === copy ? 'Br_Copied' : 'Br_Copy')}
            </button>
          </div>
        )}
      </div>
      <button type="button" className="toggle-btn" onClick={() => showNotice(null)}>
        OK
      </button>
    </div>
  )
}
