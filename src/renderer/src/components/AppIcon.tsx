import React from 'react'
import brandLogo from '../assets/brand/centibot.svg'

export type IconName = 'bookmark' | 'check' | 'pin' | 'brand' | 'compose' | 'tasks' | 'agent' | 'wechat' | 'knowledge' | 'skills' | 'folder' | 'chat' | 'plus' | 'settings' | 'more' | 'code' | 'document' | 'arrow' | 'arrowLeft' | 'attach' | 'download' | 'send' | 'user' | 'weather' | 'sidebar' | 'sliders' | 'shield' | 'activity' | 'server' | 'refresh' | 'history' | 'close' | 'search' | 'globe'

const paths: Record<IconName, React.ReactNode> = {
  check: <path d="m5 12 4.5 4.5L19 7" />,
  bookmark: <path d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4Z" />,
  pin: <><path d="m16 3 5 5-4 2-3 5-2 1-4-4 1-2 5-3 2-4ZM8 16l-5 5" /></>,
  brand: null,
  compose: <><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" /><path d="m14.5 4.5 3 3M10 15l1-4L18 4a2.1 2.1 0 0 1 3 3l-7 7-4 1Z" /></>,
  tasks: <><rect x="5" y="4.5" width="15" height="16" rx="3" /><path d="M9 3v3m7-3v3M9 11l1.5 1.5L13 10m-4 6h6" /></>,
  agent: <><rect x="4" y="7" width="16" height="13" rx="4" /><path d="M12 3v4M2 12v4m20-4v4m-13 0h6" /><circle cx="9" cy="12" r=".8" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r=".8" fill="currentColor" stroke="none" /></>,
  wechat: <><path d="M14.5 15.5c-1.1.6-2.3.9-3.5.9H7l-3.5 2 .8-3.9A6 6 0 0 1 2 10C2 6.7 5.6 4 10 4s8 2.7 8 6" /><path d="M14.5 10c3.6 0 6.5 2.3 6.5 5.2 0 1.2-.5 2.3-1.4 3.2l.6 2.6-3-1.2h-2.7c-3.6 0-6.5-2-6.5-4.6S10.9 10 14.5 10Z" /><path d="M7 9h.01M12 9h.01m.5 6h.01M17 15h.01" strokeWidth="2.6" /></>,
  knowledge: <><path d="M12 5v15M3 5c3-1.5 6-1.5 9 0 3-1.5 6-1.5 9 0v14c-3-1.5-6-1.5-9 0-3-1.5-6-1.5-9 0V5Z" /><path d="m6 9 3 .5M15 9.5l3-.5" /></>,
  skills: <><path d="m13 2-2 7H4l7 5-2 8 11-13h-7l2-7Z" /></>,
  folder: <path d="M3 7V5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 2h18" />,
  chat: <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H8l-4 2 1-4a7.5 7.5 0 1 1 15-5.5Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  settings: <><path d="m9 3-1 3-3 .5-1.5 3L5.5 12l-2 2.5 1.5 3 3 .5 1 3h6l1-3 3-.5 1.5-3-2-2.5 2-2.5-1.5-3L16 6l-1-3H9Z" /><circle cx="12" cy="12" r="3" /></>,
  more: <><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></>,
  code: <><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20" /></>,
  document: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" /><path d="M14 3v6h6M8 13h8m-8 4h5" /></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  arrowLeft: <path d="M19 12H5m5-5-5 5 5 5" />,
  attach: <path d="m8 13 7-7a3.5 3.5 0 0 1 5 5L10 21a5 5 0 0 1-7-7L13 4m-7 12 9-9" />,
  download: <><path d="M12 3v13" /><path d="m6 11 6 6 6-6" /><path d="M5 21h14" /></>,
  send: <path d="M12 19V5m-6 6 6-6 6 6" />,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" /></>,
  weather: <><path d="M7 19h11a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1A3.5 3.5 0 0 0 7 19Z" /><path d="M6 3v2M2 7l1.5 1M10 3l-1 2" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M5.5 8h1m-1 4h1" /></>,
  sliders: <><path d="M4 7h7m4 0h5M4 17h3m4 0h9" /><circle cx="13" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  shield: <><path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  activity: <><path d="M3 12h4l3-7 4 14 3-7h4" /></>,
  server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 17.5h.01m8-10h3m-3 10h3" /></>,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" /></>,
  history: <><path d="M3 5v5h5" /><path d="M3.5 9A9 9 0 1 1 4 16M12 7v5l3 2" /></>,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></>,
}

const AppIcon: React.FC<{ name: IconName; size?: number; className?: string }> = ({ name, size = 20, className }) => name === 'brand' ? (
  <img src={brandLogo} width={size} height={size} className={className} alt="" aria-hidden="true" draggable={false} />
) : (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    {paths[name]}
  </svg>
)

export default AppIcon
