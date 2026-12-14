import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import AppDialogProvider from './components/AppDialogProvider'
import './styles/global.css'

try {
  const appearance = JSON.parse(localStorage.getItem('centibot-appearance') || '{}') as { theme?: string; fontSize?: number; compact?: boolean }
  const root = document.documentElement
  root.dataset.theme = appearance.theme === 'dark' || appearance.theme === 'light'
    ? appearance.theme
    : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  root.dataset.fontSize = String(typeof appearance.fontSize === 'number' && appearance.fontSize >= 12 && appearance.fontSize <= 24 ? appearance.fontSize : 14)
  root.style.setProperty('--chat-font-size', `${typeof appearance.fontSize === 'number' && appearance.fontSize >= 12 && appearance.fontSize <= 24 ? appearance.fontSize : 14}px`)
  root.dataset.compact = String(appearance.compact === true)
} catch { /* Use the default appearance when stored preferences are unavailable. */ }

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
systemTheme.addEventListener('change', () => {
  try {
    const appearance = JSON.parse(localStorage.getItem('centibot-appearance') || '{}') as { theme?: string }
    if (appearance.theme === undefined || appearance.theme === 'system') document.documentElement.dataset.theme = systemTheme.matches ? 'dark' : 'light'
  } catch { /* Keep the current theme when preference storage is unavailable. */ }
})

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppDialogProvider>
      <App />
    </AppDialogProvider>
  </React.StrictMode>
)
