import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { startLiveAxis } from './app/liveAxis'
import './styles.css'

startLiveAxis()

createRoot(document.getElementById('root')!).render(<App />)
