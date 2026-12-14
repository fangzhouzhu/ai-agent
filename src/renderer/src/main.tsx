import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AppDialogProvider from './components/AppDialogProvider'
import './styles/global.css'

try {
  const appearance = JSON.parse(localStorage.getItem('centibot-appearance') || '{}') as { theme?: string; fontSize?: string; compact?: boolean }
  const root = document.documentElement
  root.dataset.theme = appearance.theme === 'dark' || appearance.theme === 'light'
    ? appearance.theme
    : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  root.dataset.fontSize = ['small', 'medium', 'large'].includes(appearance.fontSize ?? '') ? appearance.fontSize : 'medium'
  root.dataset.compact = String(appearance.compact === true)
} catch { /* Use the default appearance when stored preferences are unavailable. */ }

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppDialogProvider>
      <App />
    </AppDialogProvider>
  </React.StrictMode>
)
