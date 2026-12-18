import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AppTooltip from './components/AppTooltip'
import AppDialogProvider from './components/AppDialogProvider'
import { initializeAppearance } from './appearance'
import './styles/global.css'

initializeAppearance()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppDialogProvider>
      <App />
      <AppTooltip />
    </AppDialogProvider>
  </React.StrictMode>
)
