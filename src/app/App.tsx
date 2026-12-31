// Window skeleton (§3): menu bar / toolbar / left-right panels / spectrum area / status bar + Options collapse
import { useCallback, useEffect, useRef, useState } from 'react'
import { MenuBar } from '../menu/MenuBar'
import { TopBar } from '../toolbar/TopBar'
import { VideoInputPanel } from '../panels/VideoInputPanel'
import { SerialPortPanel, SensorPanel } from '../panels/SerialPanels'
import { VideoOptionsPanel } from '../panels/VideoOptionsPanel'
import { VideoControlsWindow } from '../panels/VideoControlsWindow'
import { CompareWindow } from '../panels/CompareWindow'
import { LightWindow } from '../panels/LightWindow'
import { TransmissionWindow } from '../panels/TransmissionWindow'
import { AutoCalWindow } from '../panels/AutoCalWindow'
import { LinesWindow } from '../panels/LinesWindow'
import { LogWindow } from '../panels/LogWindow'
import { AbsorbanceWindow } from '../panels/AbsorbanceWindow'
import { HdrWindow } from '../panels/HdrWindow'
import { StackWindow } from '../panels/StackWindow'
import { MosaicWindow } from '../panels/MosaicWindow'
import { GratingWindow } from '../panels/GratingWindow'
import { TurntablePanel, useTurntablePanelVisible } from '../panels/TurntablePanel'
import { TiltWindow } from '../panels/TiltWindow'
import { SensorsWindow } from '../panels/SensorsWindow'
import { ReportWindow } from '../panels/ReportWindow'
import { FiltersPanel } from '../panels/FiltersPanel'
import { LightPanel } from '../panels/LightPanel'
import { FilesPanel } from '../panels/FilesPanel'
import { SensorSamplesPanel } from '../panels/SensorSamplesPanel'
import { InfoWindow } from '../info/InfoWindow'
import { SpectrumView, type SpectrumMeasure } from '../spectrum/SpectrumView'
import { StatusBar } from '../spectrum/StatusBar'
import { setSettings, useAppState } from './store'
import { useT } from '../i18n'
import { loadDataText, openDataFile } from '../core/files'
import { initAverageAutosave, readLastSpectrum } from './averageAutosave'
import { applyTrimPreset, connectCamera } from './engine'
import { CalibrationHint } from '../components/CalibrationHint'
import { NoticeBar } from '../components/NoticeBar'
// ColorCubes logo from the VB.NET FormAbout.resx (PictureBox1, shown at 53×50)
import aboutLogo from './icons/aboutLogo.png'

export function App() {
  const { settings } = useAppState()
  const turntablePanel = useTurntablePanelVisible()
  const [measure, setMeasure] = useState<SpectrumMeasure | null>(null)
  const [showAbout, setShowAbout] = useState(false)
  const [showVideoControls, setShowVideoControls] = useState(false)
  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const settingsInit = useRef(settings)

  useEffect(() => initAverageAutosave(), [])

  // Startup: auto-reconnect if Connected=True; otherwise load back LastSpectrum (§13.5)
  useEffect(() => {
    if (settingsInit.current.Connected) {
      void connectCamera().catch(() => undefined)
    } else {
      const last = readLastSpectrum()
      if (last) loadDataText(last, 'LastSpectrum')
    }
  }, [])

  // Measurement updates use a ref-throttle to avoid per-frame setState re-rendering the whole tree
  // trailing flush: the last update within the throttle window is applied late, otherwise the status bar keeps stale values when frames stop
  const lastMeasureUpdate = useRef(0)
  const pendingMeasure = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onMeasure = useCallback((m: SpectrumMeasure) => {
    const now = performance.now()
    const elapsed = now - lastMeasureUpdate.current
    if (pendingMeasure.current) clearTimeout(pendingMeasure.current)
    if (elapsed > 100) {
      lastMeasureUpdate.current = now
      setMeasure(m)
    } else {
      pendingMeasure.current = setTimeout(() => {
        lastMeasureUpdate.current = performance.now()
        setMeasure(m)
      }, 100 - elapsed)
    }
  }, [])

  const optionsOn = settings.OptionsVisible
  const controlsOn = settings.ControlsVisible

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // Whole-window drop zone: drop a .txt/.csv to load a spectrum (§6.3)
        e.preventDefault()
        const f = e.dataTransfer.files?.[0]
        if (f) void openDataFile(f)
      }}
    >
      <MenuBar onAbout={() => setShowAbout(true)} />
      <TopBar spectrumCanvas={() => spectrumCanvasRef.current} />
      <div className="main-area">
        <div className="panels-row">
          {/* Web layout: the Light panel is always shown; Video input device + Filters only with "Camera & filters" */}
          {/* §3.2 / §3.3: Options adds the remaining panels; TCD mode replaces left-column panels */}
          {controlsOn && (
            <div className="panels-left">
              {settings.SensorType === 'WebCam' ? (
                <>
                  <VideoInputPanel />
                  {optionsOn && (
                    <VideoOptionsPanel
                      controlsOpen={showVideoControls}
                      onToggleControls={() => setShowVideoControls((v) => !v)}
                    />
                  )}
                </>
              ) : (
                <>
                  <SerialPortPanel />
                  {optionsOn && <SensorPanel />}
                </>
              )}
              {optionsOn && <FilesPanel />}
            </div>
          )}
          <div className="panels-right">
            <div className="panels-row" style={{ alignItems: 'stretch' }}>
              {controlsOn && (
                <div style={{ width: 300, flexShrink: 0 }}>
                  <FiltersPanel />
                </div>
              )}
              <div style={{ flex: controlsOn && optionsOn ? '0 1 480px' : '1 1 480px', display: 'flex', minWidth: 300 }}>
                <LightPanel />
              </div>
              {optionsOn && (
                <div style={{ flex: 1, display: 'flex', minWidth: 0 }}>
                  <SensorSamplesPanel />
                </div>
              )}
            </div>
            {turntablePanel && <TurntablePanel />}
          </div>
        </div>
        <div className="spectrum-area">
          <SpectrumView ref={spectrumCanvasRef} onMeasure={onMeasure} />
        </div>
      </div>
      <StatusBar measure={measure} />
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
      {settings.InfoVisible && <InfoWindow />}
      {showVideoControls && <VideoControlsWindow onClose={() => setShowVideoControls(false)} />}
      {settings.CompareVisible && <CompareWindow onClose={() => setSettings({ CompareVisible: false })} />}
      {settings.LightVisible && <LightWindow onClose={() => setSettings({ LightVisible: false })} />}
      {settings.TransVisible && <TransmissionWindow onClose={() => setSettings({ TransVisible: false })} />}
      {settings.AutoCalVisible && <AutoCalWindow onClose={() => setSettings({ AutoCalVisible: false })} />}
      {settings.LinesVisible && <LinesWindow onClose={() => setSettings({ LinesVisible: false })} />}
      {settings.LogVisible && <LogWindow onClose={() => setSettings({ LogVisible: false })} />}
      {settings.AbsVisible && <AbsorbanceWindow onClose={() => setSettings({ AbsVisible: false })} />}
      {settings.HdrVisible && <HdrWindow onClose={() => setSettings({ HdrVisible: false })} />}
      {settings.StackVisible && <StackWindow onClose={() => setSettings({ StackVisible: false })} />}
      {settings.MosaicVisible && <MosaicWindow onClose={() => setSettings({ MosaicVisible: false })} />}
      {settings.GratingVisible && <GratingWindow onClose={() => setSettings({ GratingVisible: false })} />}
      {settings.TiltVisible && <TiltWindow onClose={() => setSettings({ TiltVisible: false })} />}
      {settings.SensorsVisible && <SensorsWindow onClose={() => setSettings({ SensorsVisible: false })} />}
      {settings.ReportVisible && <ReportWindow onClose={() => setSettings({ ReportVisible: false })} />}
      <CalibrationHint onCalibrate={() => applyTrimPreset(1000, 2000, 436, 546)} />
      <NoticeBar />
    </div>
  )
}

const REPO_URL = 'https://github.com/radoslawo81/WebSpectrometer2.0'
const SITE_URL = 'https://radoslawo81.github.io/WebSpectrometer2.0/'

function AboutDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.3)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 3000,
      }}
      onClick={onClose}
    >
      <div
        className="group-box"
        style={{ width: 460, padding: 20, textAlign: 'center' }}
        onClick={(e) => e.stopPropagation()}
      >
        <img src={aboutLogo} alt="" draggable={false} style={{ width: 53, height: 50, objectFit: 'contain' }} />
        <h3 style={{ marginBottom: 4 }}>WebSpectrometer2.0</h3>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10 }}>
          {t('About_Version')} {__APP_VERSION__}
        </div>
        <p style={{ margin: '8px 0' }}>{t('Msg_About')}</p>
        <p style={{ margin: '8px 0', fontSize: 11, color: 'var(--text-muted)' }}>
          {t('About_Based1')}{' '}
          <a href="https://www.theremino.com/en/downloads/automation#spectrometer" target="_blank" rel="noreferrer">
            Theremino Spectrometer V5.0
          </a>{' '}
          {t('About_Based2')}{' '}
          <a href="https://github.com/jayden-sudo/WebSpectrometer" target="_blank" rel="noreferrer">
            jayden-sudo/WebSpectrometer
          </a>
          .
        </p>
        <p style={{ margin: '8px 0', fontSize: 11, color: 'var(--text-muted)' }}>{t('About_Credits')}</p>
        <p style={{ margin: '8px 0', fontSize: 12 }}>
          <a href={REPO_URL} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
            github.com/radoslawo81/WebSpectrometer2.0
          </a>
          <br />
          <a href={SITE_URL} target="_blank" rel="noreferrer">
            radoslawo81.github.io/WebSpectrometer2.0
          </a>
          {' · GNU GPL v3'}
        </p>
        {__COMMIT_SHA__ && (
          <p style={{ margin: '8px 0', fontSize: 11, color: 'var(--text-muted)' }}>
            Build:{' '}
            <a
              href={`${REPO_URL}/commit/${__COMMIT_SHA__}`}
              target="_blank"
              rel="noreferrer"
              style={{ fontFamily: 'monospace' }}
            >
              {__COMMIT_SHA__.slice(0, 7)}
            </a>
            {` (${__BUILD_DATE__})`}
          </p>
        )}
        <button type="button" className="toggle-btn" style={{ marginTop: 12, minWidth: 80 }} onClick={onClose}>
          OK
        </button>
      </div>
    </div>
  )
}
