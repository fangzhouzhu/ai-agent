import React from 'react'
import brandLogo from '../assets/brand/sage.svg'

export type IconName = 'slides' | 'terminal' | 'image' | 'scan' | 'chip' | 'info' | 'bookmark' | 'check' | 'pin' | 'brand' | 'compose' | 'chatPlus' | 'checklist' | 'library' | 'tasks' | 'clock' | 'extensions' | 'apps' | 'chevronRight' | 'agent' | 'wechat' | 'knowledge' | 'skills' | 'folder' | 'chat' | 'plus' | 'settings' | 'more' | 'code' | 'document' | 'arrow' | 'arrowLeft' | 'attach' | 'download' | 'send' | 'user' | 'sidebar' | 'sliders' | 'shield' | 'activity' | 'server' | 'refresh' | 'copy' | 'editMessage' | 'history' | 'close' | 'search' | 'globe' | 'edit' | 'trash' | 'play' | 'pause' | 'stop' | 'restart' | 'power' | 'openExternal' | 'alert' | 'list'

const paths: Record<IconName, React.ReactNode> = {
  slides: <path d="M2 4h20M4 4v12h16V4M12 2v2M12 16v2m-4 4 4-4 4 4M7 12l3-3 3 2 4-4" />,
  terminal: <><rect x="2.5" y="3" width="19" height="18" rx="4" /><path d="m7 9 3 3-3 3m6 0h4" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="9" cy="9" r="1.5" /><path d="m4 18 4-4 3 3 6-6 4 4" /></>,
  scan: <path d="M3 8V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-3M2 12h20" />,
  chip: <><rect x="5" y="5" width="14" height="14" rx="2" /><path d="M8 2v3m4-3v3m4-3v3M8 19v3m4-3v3m4-3v3M2 8h3m-3 4h3m-3 4h3M19 8h3m-3 4h3m-3 4h3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.5" /></>,
  play: <path d="M6 5.4a1 1 0 0 1 1.52-.86l11 6.6a1 1 0 0 1 0 1.72l-11 6.6A1 1 0 0 1 6 18.6Z" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth="2.4" />,
  stop: <rect x="5" y="5" width="14" height="14" rx="2" />,
  restart: <path d="M4 4v5h5M4.3 9A8.3 8.3 0 1 1 4 14.3" />,
  power: <path d="M12 2.75v9m-5.5-6a8.5 8.5 0 1 0 11 0" />,
  openExternal: <path d="M6 18 18 6M7.5 6H18v10.5" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.5h.01" /></>,
  list: <path d="M8 6h12M8 12h12M8 18h8M4 6h.01M4 12h.01M4 18h.01" />,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  bookmark: <path d="M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4Z" />,
  pin: <><path d="m16 3 5 5-4 2-3 5-2 1-4-4 1-2 5-3 2-4ZM8 16l-5 5" /></>,
  brand: null,
  compose: <><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" /><path d="m14.5 4.5 3 3M10 15l1-4L18 4a2.1 2.1 0 0 1 3 3l-7 7-4 1Z" /></>,
  chatPlus: <>
    <path d="M7.5 3h9a5.25 5.25 0 0 1 5.25 5.25v5.25a5.25 5.25 0 0 1-5.25 5.25h-6L5.25 22v-3.75a5.25 5.25 0 0 1-3-4.75V8.25A5.25 5.25 0 0 1 7.5 3Z" />
    <path d="M12 7.5v6.75M8.625 10.875h6.75" />
  </>,
  checklist: <><rect x="2.25" y="2.25" width="19.5" height="19.5" rx="3" /><path d="M7.5 9h1.2m-1.2 4.5 3 3 6.75-7.5" /></>,
  library: <><rect x="2.67" y="4" width="10.66" height="16" rx="1.5" /><path d="M8 4v16" /><rect x="13.5" y="5" width="5.33" height="15.5" rx="1.5" transform="rotate(-14 13.5 5)" /></>,
  tasks: <><rect x="4" y="4" width="16" height="17" rx="4" /><path d="M9 2.5v3m6-3v3M8.5 13l2.5 2.5 4.5-5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 6.5V12l3.5 2" /></>,
  apps: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
  extensions: <path d="M5.5 5H9a2.5 2.5 0 1 1 5 0h2.5A2.5 2.5 0 0 1 19 7.5V10a2.5 2.5 0 1 1 0 5v3.5a2.5 2.5 0 0 1-2.5 2.5H14a2.5 2.5 0 1 0-5 0H5.5A2.5 2.5 0 0 1 3 18.5v-11A2.5 2.5 0 0 1 5.5 5Z" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  agent: <><rect x="4" y="7" width="16" height="13" rx="4" /><path d="M12 3v4M2 12v4m20-4v4m-13 0h6" /><circle cx="9" cy="12" r=".8" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r=".8" fill="currentColor" stroke="none" /></>,
  wechat: <><path d="M7 16H6l-3 1 .8-3A6 6 0 0 1 2 10c0-3.6 3.4-6.5 7.5-6.5 3.4 0 6.3 2 7.2 4.5" /><path d="M22 15a6.5 5.5 0 1 0-6.5 5.5q1.4 0 2.6-.5l3.4 1-.8-2.8Q22 17 22 15Z" /><path d="M6.5 9h.01M11 9h.01M14 15h.01M18 15h.01" strokeWidth="2.2" /></>,
  knowledge: <path d="M12 6C9 4 6 3.5 2.5 4.5v14C6 17.5 9 18 12 20c3-2 6-2.5 9.5-1.5v-14C18 3.5 15 4 12 6v14" />,
  skills: <><path d="m13 2-2 7H4l7 5-2 8 11-13h-7l2-7Z" /></>,
  folder: <path d="M3 7V5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 2h18" />,
  chat: <path d="M21 11.5c0 4.7-4 8.5-9 8.5a10 10 0 0 1-3.8-.75L3 21l1.5-4.8A8.1 8.1 0 0 1 3 11.5C3 6.8 7 3 12 3s9 3.8 9 8.5Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  settings: <><path d="m10 3 4 0 .7 2.1 2 .9 2.1-.6 2 3.5-1.6 1.6v3l1.6 1.6-2 3.5-2.1-.6-2 .9L14 21h-4l-.7-2.1-2-.9-2.1.6-2-3.5 1.6-1.6v-3L3.2 8.9l2-3.5 2.1.6 2-.9Z" /><circle cx="12" cy="12" r="3" /></>,
  more: <><circle cx="5" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="19" cy="12" r="1" fill="currentColor" /></>,
  code: <><path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 20" /></>,
  document: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" /><path d="M14 3v6h6M8 13h8m-8 4h5" /></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  arrowLeft: <path d="M19 12H5m5-5-5 5 5 5" />,
  attach: <path d="m8 13 7-7a3.5 3.5 0 0 1 5 5L10 21a5 5 0 0 1-7-7L13 4m-7 12 9-9" />,
  download: <><path d="M12 3v13" /><path d="m6 11 6 6 6-6" /><path d="M5 21h14" /></>,
  send: <path d="M12 19V5m-6 6 6-6 6 6" />,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21v-2a7 7 0 0 1 14 0v2" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16M5.5 8h1m-1 4h1" /></>,
  sliders: <><path d="M4 7h7m4 0h5M4 17h3m4 0h9" /><circle cx="13" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  shield: <><path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  activity: <><path d="M3 12h4l3-7 4 14 3-7h4" /></>,
  server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 17.5h.01m8-10h3m-3 10h3" /></>,
  editMessage: <><path d="M11.25 3.75H6A2.25 2.25 0 0 0 3.75 6v12A2.25 2.25 0 0 0 6 20.25h12A2.25 2.25 0 0 0 20.25 18v-5.25" /><path d="M17.25 3.75a2.12 2.12 0 0 1 3 3L12 15l-3 .75.75-3z" /></>,
  copy: <><rect x="8.25" y="8.25" width="12" height="12" rx="2.25" /><path d="M3.75 15V6a2.25 2.25 0 0 1 2.25-2.25h9" /></>,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" /></>,
  history: <><path d="M3 5v5h5" /><path d="M3.5 9A9 9 0 1 1 4 16M12 7v5l3 2" /></>,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></>,
  edit: <><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></>,
  trash: <><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /></>,
}

const AppIcon: React.FC<{ name: IconName; size?: number; className?: string }> = ({ name, size = 20, className }) => name === 'brand' ? (
  <img src={brandLogo} width={size} height={size} className={className} alt="" aria-hidden="true" draggable={false} />
) : (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size <= 16 ? 1.9 : size <= 20 ? 1.8 : 1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
    {paths[name]}
  </svg>
)

export default AppIcon
