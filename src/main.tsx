import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { TrayPopover } from './components/TrayPopover'
import './styles.css'

// The tray popover window loads the same bundle with a #tray hash.
const isTrayPopover = window.location.hash === '#tray'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isTrayPopover ? <TrayPopover /> : <App />}
  </StrictMode>
)
